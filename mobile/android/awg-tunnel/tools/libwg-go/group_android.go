// SPDX-License-Identifier: Apache-2.0
package main

// int app_call(void *, int, int, int, int, int, int);
// int app_attach(void *);
// void app_detach(void *);
// void app_release(void *);
import "C"

import (
	"encoding/json"
	"errors"
	"os"
	"runtime"
	"sync"
	"unsafe"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
	"golang.org/x/sys/unix"
)

type protectedBind struct {
	conn.Bind
	ctx unsafe.Pointer
}

// Protect before Open returns, including any subsequent rebind. A persistent
// keepalive can otherwise enter the TUN before Java sees the device handle.
func (b protectedBind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	fns, actual, err := b.Bind.Open(port)
	if err != nil {
		return nil, 0, err
	}
	// StdNetBind tolerates EAFNOSUPPORT and leaves one socket nil. Its
	// Android Peek methods require the corresponding socket to exist.
	sockets, ok := b.Bind.(conn.PeekLookAtSocketFd)
	if !ok || len(fns) != 2 {
		b.Close()
		return nil, 0, errors.New("AWG requires IPv4 and IPv6 transport sockets")
	}
	for _, peek := range []func() (int, error){sockets.PeekLookAtSocketFd4, sockets.PeekLookAtSocketFd6} {
		fd, err := peek()
		if err != nil || fd < 0 || C.app_call(b.ctx, 1, C.int(fd), 0, 0, 0, 0) != 1 {
			b.Close()
			return nil, 0, errors.New("unable to protect AWG socket")
		}
	}
	return fns, actual, nil
}

type appGroup struct {
	file    *os.File
	devices []*device.Device
	reader  sync.WaitGroup
	ctx     unsafe.Pointer
}

func (g *appGroup) close() {
	g.file.Close()
	g.reader.Wait()
	for _, d := range g.devices {
		d.Close()
	}
	if g.ctx != nil {
		C.app_release(g.ctx)
	}
}

// JNI retains ownership of ctx on failure; Go always owns the duplicated FD.
//
//export awgTurnOnApps
func awgTurnOnApps(fd int32, raw string, ctx unsafe.Pointer) (id int32) {
	if unix.SetNonblock(int(fd), true) != nil {
		unix.Close(int(fd))
		return -1
	}
	g := &appGroup{file: os.NewFile(uintptr(fd), "/dev/tun")}
	defer func() {
		if id < 0 {
			g.close()
		}
	}()
	var cfg struct {
		MTU     int
		Routes  map[int]int
		Configs []struct {
			IP       uint32
			Settings string
		}
	}
	if json.Unmarshal([]byte(raw), &cfg) != nil || len(cfg.Configs) == 0 || len(cfg.Routes) == 0 || cfg.MTU < 576 || cfg.MTU > 65535 {
		return -1
	}
	for uid, index := range cfg.Routes {
		if uid < 0 || index < -1 || index == 0 || index >= len(cfg.Configs) {
			return -1
		}
	}
	r := newRouter(cfg.Routes, func(k tuple) int {
		return int(C.app_call(ctx, 0, C.int(k.proto), C.int(k.src), C.int(k.sport), C.int(k.dst), C.int(k.dport)))
	})
	var ports []*appTUN
	for i, c := range cfg.Configs {
		v := &appTUN{file: g.file, mtu: cfg.MTU, router: r, main: cfg.Configs[0].IP, local: c.IP, index: i,
			packets: make(chan []byte, 128), events: make(chan tun.Event), done: make(chan struct{})}
		ports = append(ports, v)
		d := device.NewDevice(v, protectedBind{conn.NewStdNetBind(), ctx}, device.NewLogger(device.LogLevelSilent, ""))
		g.devices = append(g.devices, d)
		if d.IpcSet(c.Settings) != nil {
			return -2
		}
		d.DisableSomeRoamingForBrokenMobileSemantics()
		if d.Up() != nil {
			return -3
		}
	}
	g.ctx = ctx
	g.reader.Add(1)
	go func() {
		defer g.reader.Done()
		// Avoid creating a Java thread on every cache miss.
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		if C.app_attach(ctx) == 1 {
			defer C.app_detach(ctx)
		}
		dispatch(ports)
	}()
	id = register(TunnelHandle{device: g.devices[0], group: g})
	if id < 0 {
		g.ctx = nil
	}
	return id
}

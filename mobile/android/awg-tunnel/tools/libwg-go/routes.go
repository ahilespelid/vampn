// SPDX-License-Identifier: Apache-2.0
package main

import (
	"encoding/binary"
	"os"
	"sync"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
)

type tuple struct {
	src, dst     uint32
	sport, dport uint16
	proto        byte
}

// No IP options, fragments or protocols for which Android cannot identify an owner.
func parseTuple(p []byte) (tuple, bool) {
	be := binary.BigEndian
	if len(p) < 28 || p[0] != 0x45 || int(be.Uint16(p[2:])) != len(p) || be.Uint16(p[6:])&0xbfff != 0 {
		return tuple{}, false
	}
	switch p[9] {
	case protoTCP:
		if len(p) < 40 || p[32]>>4 < 5 || int(p[32]>>4)*4+20 > len(p) {
			return tuple{}, false
		}
	case protoUDP:
		if int(be.Uint16(p[24:])) != len(p)-20 {
			return tuple{}, false
		}
	default:
		return tuple{}, false
	}
	k := tuple{be.Uint32(p[12:]), be.Uint32(p[16:]), be.Uint16(p[20:]), be.Uint16(p[22:]), p[9]}
	return k, k.sport != 0 && k.dport != 0
}

// RFC 1624: adjust both the IPv4 header and the transport pseudo-header,
// preserving disabled UDP checksums and any corruption in the payload.
func translate(p []byte, pos int, addr uint32) {
	be := binary.BigEndian
	old := be.Uint32(p[pos:])
	if old == addr {
		return
	}
	delta := (^old >> 16) + (^old & 65535) + (addr >> 16) + (addr & 65535)
	fix := func(i int, udp bool) {
		c := be.Uint16(p[i:])
		if udp && c == 0 {
			return
		}
		s := uint32(^c) + delta
		for s > 65535 {
			s = s>>16 + s&65535
		}
		c = ^uint16(s)
		if udp && c == 0 {
			c = 65535
		}
		be.PutUint16(p[i:], c)
	}
	fix(10, false)
	if p[9] == protoUDP {
		fix(26, true)
	} else {
		fix(36, false)
	}
	be.PutUint32(p[pos:], addr)
}

type mapping struct {
	index   int
	checked time.Time
}

type router struct {
	uidRoutes map[int]int
	owner     func(tuple) int
	mu        sync.Mutex
	flows     map[tuple]mapping
	ring      [8192]tuple
	next      int
}

func newRouter(routes map[int]int, owner func(tuple) int) *router {
	return &router{uidRoutes: routes, owner: owner, flows: make(map[tuple]mapping)}
}

// One outbound reader. Don't hold the reverse-path lock during a Binder call.
func (r *router) route(p []byte, now time.Time) int {
	k, ok := parseTuple(p)
	if !ok {
		return -1
	}
	ttl := 5 * time.Second
	// A UDP tuple can move between apps without an observable opening handshake.
	refresh := k.proto == protoUDP || p[33]&tcpSYN != 0
	r.mu.Lock()
	m, found := r.flows[k]
	if found && !refresh && now.Sub(m.checked) < ttl {
		r.mu.Unlock()
		return m.index
	}
	if found && refresh && k.proto == protoTCP {
		r.flows[k] = mapping{index: -1}
	}
	r.mu.Unlock()
	uid := r.owner(k)
	// Android's shared resolver normally has a system UID and uses main.
	// Never infer ownership from port 53: apps can also send their own DNS.
	if uid < 0 {
		if found {
			r.mu.Lock()
			r.flows[k] = mapping{index: -1}
			r.mu.Unlock()
		}
		return -1
	}
	index := r.uidRoutes[uid]
	r.mu.Lock()
	if !found {
		delete(r.flows, r.ring[r.next])
		r.ring[r.next] = k
		r.next = (r.next + 1) % len(r.ring)
	}
	r.flows[k] = mapping{index, now}
	r.mu.Unlock()
	return index
}

func (r *router) accept(p []byte, main uint32, index int, now time.Time) bool {
	k, ok := parseTuple(p)
	if !ok {
		return false
	}
	r.mu.Lock()
	m, ok := r.flows[tuple{main, k.src, k.dport, k.sport, k.proto}]
	r.mu.Unlock()
	return ok && m.index == index && now.Sub(m.checked) < 5*time.Minute
}

// Each device owns its input queue and event channel. Only the group owns
// the Android FD, which is nonblocking and registered with Go's poller.
type appTUN struct {
	file        *os.File
	mtu         int
	router      *router
	main, local uint32
	index       int
	packets     chan []byte
	events      chan tun.Event
	done        chan struct{}
	once        sync.Once
}

func (v *appTUN) File() *os.File           { return v.file }
func (v *appTUN) Name() (string, error)    { return "app", nil }
func (v *appTUN) MTU() (int, error)        { return v.mtu, nil }
func (v *appTUN) BatchSize() int           { return 1 }
func (v *appTUN) Events() <-chan tun.Event { return v.events }
func (v *appTUN) Close() error {
	v.once.Do(func() { close(v.done); close(v.events) })
	return nil
}
func (v *appTUN) Read(bufs [][]byte, sizes []int, offset int) (int, error) {
	select {
	case <-v.done:
		return 0, os.ErrClosed
	case p := <-v.packets:
		sizes[0] = copy(bufs[0][offset:], p)
		return 1, nil
	}
}
func (v *appTUN) Write(bufs [][]byte, offset int) (int, error) {
	for i, b := range bufs {
		p := b[offset:]
		if !v.router.accept(p, v.main, v.index, time.Now()) || binary.BigEndian.Uint32(p[16:]) != v.local {
			continue
		}
		translate(p, 16, v.main)
		tracker.observe(p, false)
		if _, err := v.file.Write(p); err != nil {
			return i, err
		}
	}
	return len(bufs), nil
}

func dispatch(ports []*appTUN) {
	main := ports[0]
	buf := make([]byte, 65535)
	for {
		n, err := main.file.Read(buf)
		if err != nil {
			return
		}
		p := buf[:n]
		if n < 20 || binary.BigEndian.Uint32(p[12:]) != main.main {
			continue
		}
		i := main.router.route(p, time.Now())
		if i < 0 || i >= len(ports) {
			continue
		}
		v := ports[i]
		tracker.observe(p, true)
		translate(p, 12, v.local)
		select {
		case v.packets <- append([]byte(nil), p...):
		default: // Congestion on one key must not block other applications.
		}
	}
}

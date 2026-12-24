package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
	"golang.org/x/sys/unix"
)

func TestFanout(t *testing.T) {
	fds, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_DGRAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, fd := range fds {
		if err := unix.SetNonblock(fd, true); err != nil {
			t.Fatal(err)
		}
	}
	file := os.NewFile(uintptr(fds[0]), "tun")
	client := os.NewFile(uintptr(fds[1]), "client")
	defer file.Close()
	defer client.Close()
	if err := client.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	r := newRouter(map[int]int{10: 1, 11: -1}, func(k tuple) int { return int(k.sport) })
	var ports []*appTUN
	for i, local := range []uint32{1, 5} {
		v := &appTUN{file: file, router: r, main: 1, local: local, index: i, packets: make(chan []byte, 8), done: make(chan struct{}), events: make(chan tun.Event)}
		defer v.Close()
		ports = append(ports, v)
	}
	done := make(chan struct{})
	go func() { defer close(done); dispatch(ports) }()
	for _, sport := range []uint16{11, 10, 12} {
		if _, err := client.Write(packet(17, 1, 2, sport, 443)); err != nil {
			t.Fatal(err)
		}
	}
	for i, sport := range []uint16{12, 10} {
		select {
		case p := <-ports[i].packets:
			if !bytes.Equal(p, packet(17, ports[i].local, 2, sport, 443)) {
				t.Fatal("wrong tunnel or SNAT")
			}
		case <-time.After(time.Second):
			t.Fatal("no packet")
		}
	}
	for _, v := range ports {
		if _, err := v.Write([][]byte{packet(17, 2, v.local, 443, 10)}, 0); err != nil {
			t.Fatal(err)
		}
	}
	buf := make([]byte, 128)
	n, err := client.Read(buf)
	if err != nil || !bytes.Equal(buf[:n], packet(17, 2, 1, 443, 10)) {
		t.Fatal("reply", err)
	}
	file.Close()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("reader still running")
	}
}

func TestCacheLimit(t *testing.T) {
	r := newRouter(nil, func(tuple) int { return 12345 })
	for i := 1; i <= 20000; i++ {
		r.route(packet(17, 1, 2, uint16(i), 443), time.Now())
	}
	if len(r.flows) != len(r.ring) {
		t.Fatal(len(r.flows))
	}
}

func sum(b []byte, s uint32) uint16 {
	for len(b) > 1 {
		s += uint32(binary.BigEndian.Uint16(b))
		b = b[2:]
	}
	if len(b) > 0 {
		s += uint32(b[0]) << 8
	}
	for s > 65535 {
		s = s>>16 + s&65535
	}
	return ^uint16(s)
}

func packet(proto byte, src, dst uint32, sport, dport uint16) []byte {
	p := make([]byte, 41)
	p[0], p[3], p[8], p[9] = 0x45, 41, 64, proto
	be := binary.BigEndian
	be.PutUint32(p[12:], src)
	be.PutUint32(p[16:], dst)
	be.PutUint16(p[20:], sport)
	be.PutUint16(p[22:], dport)
	pos := 36
	if proto == 17 {
		p[25] = 21
		pos = 26
	} else {
		p[32] = 0x50
	}
	p[40] = 7
	be.PutUint16(p[10:], sum(p[:20], 0))
	be.PutUint16(p[pos:], sum(p[12:], uint32(proto)+21))
	return p
}

func TestTranslation(t *testing.T) {
	for _, proto := range []byte{6, 17} {
		for _, pos := range []int{12, 16} {
			p := packet(proto, 0x0affffee, 0xc0a80101, 12345, 443)
			translate(p, pos, 0x0a000002)
			if binary.BigEndian.Uint32(p[pos:]) != 0x0a000002 || sum(p[:20], 0) != 0 || sum(p[12:], uint32(proto)+21) != 0 {
				t.Fatal(proto, pos)
			}
		}
	}
	p := packet(17, 1, 2, 3, 4)
	p[26], p[27] = 0, 0
	translate(p, 12, 42)
	if binary.BigEndian.Uint16(p[26:]) != 0 {
		t.Fatal("UDP checksum enabled")
	}
}

func TestRouting(t *testing.T) {
	uid, calls := 12345, 0
	r := newRouter(map[int]int{12345: 1, 23456: -1}, func(tuple) int { calls++; return uid })
	now := time.Now()
	p := packet(6, 1, 2, 3, 4)
	if r.route(p, now) != 1 || r.route(p, now) != 1 || calls != 1 {
		t.Fatal("cache")
	}
	if !r.accept(packet(6, 2, 5, 4, 3), 1, 1, now) || r.accept(packet(6, 2, 1, 4, 3), 1, 0, now) {
		t.Fatal("reverse mapping")
	}
	uid = 23456
	udp := packet(17, 1, 2, 3, 443)
	if r.route(udp, now) != -1 {
		t.Fatal("blocked UDP")
	}
	uid = 12345
	if r.route(udp, now.Add(time.Millisecond)) != 1 {
		t.Fatal("UDP socket changed owner")
	}
	uid = 23456
	if r.route(udp, now.Add(2*time.Millisecond)) != -1 {
		t.Fatal("blocked app inherited previous UDP route")
	}
	p[33] = 2
	if r.route(p, now) != -1 {
		t.Fatal("reused tuple")
	}
	uid = -1
	if r.route(packet(17, 1, 2, 3, 53), now) != -1 || r.route(p, now) != -1 {
		t.Fatal("unknown owner")
	}
	uid = 1051
	if r.route(packet(17, 1, 2, 3, 53), now) != 0 {
		t.Fatal("system resolver")
	}
	uid = 12345
	if r.route(packet(17, 1, 2, 3, 53), now.Add(time.Minute)) != 1 {
		t.Fatal("expired")
	}
	for i := range p {
		if r.route(p[:i], now) != -1 {
			t.Fatal("truncated")
		}
	}
	p[6] = 0x20
	if r.route(p, now) != -1 {
		t.Fatal("fragment")
	}
}

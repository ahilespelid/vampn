package main

import (
	"encoding/binary"
	"encoding/json"
	"testing"
	"time"
)

// v4tcp собирает IPv4+TCP пакет с полезной нагрузкой n байт.
func v4tcp(src, dst [4]byte, sport, dport uint16, seq, ack uint32, flags byte, n int) []byte {
	p := make([]byte, 20+20+n)
	p[0] = 0x45
	binary.BigEndian.PutUint16(p[2:4], uint16(len(p)))
	p[9] = protoTCP
	copy(p[12:16], src[:])
	copy(p[16:20], dst[:])
	t := p[20:]
	binary.BigEndian.PutUint16(t[0:2], sport)
	binary.BigEndian.PutUint16(t[2:4], dport)
	binary.BigEndian.PutUint32(t[4:8], seq)
	binary.BigEndian.PutUint32(t[8:12], ack)
	t[12] = 5 << 4
	t[13] = flags
	return p
}

func v4udp(src, dst [4]byte, sport, dport uint16, n int) []byte {
	p := make([]byte, 20+8+n)
	p[0] = 0x45
	binary.BigEndian.PutUint16(p[2:4], uint16(len(p)))
	p[9] = protoUDP
	copy(p[12:16], src[:])
	copy(p[16:20], dst[:])
	binary.BigEndian.PutUint16(p[20:22], sport)
	binary.BigEndian.PutUint16(p[22:24], dport)
	return p
}

type snap struct {
	On    bool       `json:"on"`
	Flows []flowJSON `json:"flows"`
}

func TestTCPHandshakeDataRTTAndRetransmit(t *testing.T) {
	tr := newFlowTracker()
	clock := time.Unix(1_800_000_000, 0)
	tr.now = func() time.Time { return clock }
	tick := func(ms int) { clock = clock.Add(time.Duration(ms) * time.Millisecond) }
	app, srv := [4]byte{10, 77, 4, 9}, [4]byte{149, 154, 167, 51}
	tr.observe(v4tcp(app, srv, 40000, 443, 1000, 0, tcpSYN, 0), true) // выключен - не считается
	if len(tr.flows) != 0 {
		t.Fatal("учёт выключен, а соединение записано")
	}
	tr.start()
	tr.observe(v4tcp(app, srv, 40000, 443, 1000, 0, tcpSYN, 0), true)
	tick(120)
	tr.observe(v4tcp(srv, app, 443, 40000, 5000, 1001, tcpSYN|tcpACK, 0), false)
	tr.observe(v4tcp(app, srv, 40000, 443, 1001, 5001, tcpACK, 100), true) // данные 1001..1101
	tick(80)
	tr.observe(v4tcp(srv, app, 443, 40000, 5001, 1101, tcpACK, 1400), false)
	tr.observe(v4tcp(app, srv, 40000, 443, 1101, 6401, tcpACK, 200), true) // 1101..1301
	tick(300)
	tr.observe(v4tcp(app, srv, 40000, 443, 1101, 6401, tcpACK, 200), true) // повтор
	tick(50)
	tr.observe(v4tcp(srv, app, 443, 40000, 6401, 1301, tcpACK, 0), false) // подтверждение повтора: замера нет
	tr.observe(v4udp(app, [4]byte{8, 8, 8, 8}, 5353, 53, 30), true)
	var s snap
	if err := json.Unmarshal([]byte(tr.snapshot()), &s); err != nil {
		t.Fatal(err)
	}
	if !s.On || len(s.Flows) != 2 {
		t.Fatalf("ожидалось 2 соединения: %+v", s)
	}
	var tcp, udp flowJSON
	for _, f := range s.Flows {
		if f.Proto == "tcp" {
			tcp = f
		} else {
			udp = f
		}
	}
	if tcp.Local != "10.77.4.9:40000" || tcp.Remote != "149.154.167.51:443" {
		t.Fatalf("адреса: %s -> %s", tcp.Local, tcp.Remote)
	}
	if tcp.SynRTT != 120 || tcp.SynWaiting {
		t.Fatalf("рукопожатие: %v %v", tcp.SynRTT, tcp.SynWaiting)
	}
	if len(tcp.RTTs) != 1 || tcp.RTTs[0] != 80 {
		t.Fatalf("задержка по подтверждениям: %v", tcp.RTTs)
	}
	if tcp.Retrans != 1 || tcp.DataSegs != 3 || tcp.PktsOut != 4 || tcp.PktsIn != 3 {
		t.Fatalf("счётчики: retrans=%d segs=%d out=%d in=%d", tcp.Retrans, tcp.DataSegs, tcp.PktsOut, tcp.PktsIn)
	}
	if tcp.BytesIn != uint64(40+40+1400+40) {
		t.Fatalf("байты внутрь: %d", tcp.BytesIn)
	}
	if udp.Remote != "8.8.8.8:53" || udp.BytesOut != 58 {
		t.Fatalf("udp: %+v", udp)
	}
	tr.stop()
	if err := json.Unmarshal([]byte(tr.snapshot()), &s); err != nil || s.On || len(s.Flows) != 0 {
		t.Fatalf("после остановки учёт пуст: %+v", s)
	}
}

func TestSynWithoutAnswerAndGarbage(t *testing.T) {
	tr := newFlowTracker()
	tr.start()
	app, srv := [4]byte{10, 77, 0, 2}, [4]byte{1, 2, 3, 4}
	tr.observe(v4tcp(app, srv, 1, 443, 7, 0, tcpSYN, 0), true)
	tr.observe(v4tcp(app, srv, 1, 443, 7, 0, tcpSYN, 0), true)
	for _, junk := range [][]byte{nil, {0x45}, make([]byte, 19), append([]byte{0x60}, make([]byte, 30)...), {0x45, 0, 0, 10, 0, 0, 0, 0, 0, 6, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8}} {
		tr.observe(junk, true)
	}
	var s snap
	_ = json.Unmarshal([]byte(tr.snapshot()), &s)
	if len(s.Flows) != 1 || !s.Flows[0].SynWaiting || s.Flows[0].SynRetries != 1 {
		t.Fatalf("SYN без ответа: %+v", s.Flows)
	}
}

func TestSeqWrap(t *testing.T) {
	if !seqLE(0xfffffff0, 0x10) || seqLE(0x10, 0xfffffff0) || !seqLE(5, 5) {
		t.Fatal("сравнение номеров по модулю 2^32")
	}
}

/* SPDX-License-Identifier: Apache-2.0
 *
 * vampn: учёт трафика по соединениям внутри туннеля для «тестировать VPN».
 * Пока учёт выключен (по умолчанию), обёртка над TUN ничего не делает, кроме одной атомарной проверки.
 * Включённый учёт смотрит только заголовки IP/TCP/UDP пакетов, которые идут через туннель:
 * байты и пакеты в обе стороны, время рукопожатия TCP (SYN -> SYN/ACK) и задержку по подтверждениям данных,
 * повторы (повторно отправленные сегменты). Содержимое пакетов не читается и не сохраняется.
 */

package main

import (
	"encoding/binary"
	"encoding/json"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
)

const (
	flowMax    = 4096 // соединений в таблице, дальше новые не учитываются
	rttMax     = 64   // замеров задержки на соединение (последние)
	pendingMax = 16   // неподтверждённых сегментов на соединение
	protoTCP   = 6
	protoUDP   = 17
	tcpFIN     = 0x01
	tcpSYN     = 0x02
	tcpRST     = 0x04
	tcpACK     = 0x10
)

type flowKey struct {
	proto  uint8
	local  netip.AddrPort
	remote netip.AddrPort
}

type sentSeg struct {
	end   uint32
	at    time.Time
	valid bool
}

type flow struct {
	key               flowKey
	bytesOut, bytesIn uint64
	pktsOut, pktsIn   uint64
	first, last       time.Time
	synAt             time.Time
	synRTT            time.Duration
	synRetries        int
	rtts              []float64
	pending           [pendingMax]sentSeg
	next              int
	maxSent           uint32
	sentInit          bool
	dataSegs, retrans uint32
	fin, rst          bool
}

type flowTracker struct {
	on      atomic.Bool
	mu      sync.Mutex
	flows   map[flowKey]*flow
	started time.Time
	dropped uint64
	now     func() time.Time
}

var tracker = newFlowTracker()

func newFlowTracker() *flowTracker {
	return &flowTracker{flows: make(map[flowKey]*flow), now: time.Now}
}

func (t *flowTracker) start() {
	t.mu.Lock()
	t.flows = make(map[flowKey]*flow)
	t.started = t.now()
	t.dropped = 0
	t.mu.Unlock()
	t.on.Store(true)
}

func (t *flowTracker) stop() {
	t.on.Store(false)
	t.mu.Lock()
	t.flows = make(map[flowKey]*flow)
	t.mu.Unlock()
}

// seqLE: a <= b по модулю 2^32 (номера последовательности TCP переполняются).
func seqLE(a, b uint32) bool { return int32(a-b) <= 0 }

// observe разбирает один IP-пакет. out = пакет от приложения в туннель, иначе - из туннеля приложению.
func (t *flowTracker) observe(pkt []byte, out bool) {
	if !t.on.Load() || len(pkt) < 20 {
		return
	}
	var proto uint8
	var src, dst netip.Addr
	var l4 []byte
	switch pkt[0] >> 4 {
	case 4:
		ihl := int(pkt[0]&0x0f) * 4
		total := int(binary.BigEndian.Uint16(pkt[2:4]))
		if ihl < 20 || total > len(pkt) || total < ihl {
			return
		}
		if binary.BigEndian.Uint16(pkt[6:8])&0x1fff != 0 { // не первый фрагмент: заголовка TCP/UDP нет
			return
		}
		proto = pkt[9]
		src = netip.AddrFrom4([4]byte(pkt[12:16]))
		dst = netip.AddrFrom4([4]byte(pkt[16:20]))
		l4 = pkt[ihl:total]
	case 6:
		if len(pkt) < 40 {
			return
		}
		plen := int(binary.BigEndian.Uint16(pkt[4:6]))
		if 40+plen > len(pkt) {
			return
		}
		proto = pkt[6] // заголовки расширения не разбираются: такие пакеты пропускаются
		src = netip.AddrFrom16([16]byte(pkt[8:24]))
		dst = netip.AddrFrom16([16]byte(pkt[24:40]))
		l4 = pkt[40 : 40+plen]
	default:
		return
	}
	if proto != protoTCP && proto != protoUDP {
		return
	}
	if (proto == protoTCP && len(l4) < 20) || (proto == protoUDP && len(l4) < 8) {
		return
	}
	sport := binary.BigEndian.Uint16(l4[0:2])
	dport := binary.BigEndian.Uint16(l4[2:4])
	key := flowKey{proto: proto}
	if out {
		key.local, key.remote = netip.AddrPortFrom(src, sport), netip.AddrPortFrom(dst, dport)
	} else {
		key.local, key.remote = netip.AddrPortFrom(dst, dport), netip.AddrPortFrom(src, sport)
	}
	now := t.now()
	t.mu.Lock()
	defer t.mu.Unlock()
	f := t.flows[key]
	if f == nil {
		if len(t.flows) >= flowMax {
			t.dropped++
			return
		}
		f = &flow{key: key, first: now}
		t.flows[key] = f
	}
	f.last = now
	size := uint64(len(pkt))
	if out {
		f.bytesOut += size
		f.pktsOut++
	} else {
		f.bytesIn += size
		f.pktsIn++
	}
	if proto != protoTCP {
		return
	}
	off := int(l4[12]>>4) * 4
	if off < 20 || off > len(l4) {
		return
	}
	flags := l4[13]
	seq := binary.BigEndian.Uint32(l4[4:8])
	ack := binary.BigEndian.Uint32(l4[8:12])
	payload := len(l4) - off
	if flags&tcpRST != 0 {
		f.rst = true
	}
	if flags&tcpFIN != 0 {
		f.fin = true
	}
	if out {
		if flags&tcpSYN != 0 && flags&tcpACK == 0 {
			if f.synAt.IsZero() {
				f.synAt = now
			} else if f.synRTT == 0 {
				f.synRetries++
			}
		}
		if payload > 0 {
			end := seq + uint32(payload)
			f.dataSegs++
			if f.sentInit && seqLE(end, f.maxSent) {
				f.retrans++
				// алгоритм Карна: по повторённому сегменту задержку не меряют
				for i := range f.pending {
					if f.pending[i].valid && seqLE(f.pending[i].end, end) {
						f.pending[i].valid = false
					}
				}
				return
			}
			f.maxSent, f.sentInit = end, true
			f.pending[f.next] = sentSeg{end: end, at: now, valid: true}
			f.next = (f.next + 1) % pendingMax
		}
		return
	}
	if flags&tcpSYN != 0 && flags&tcpACK != 0 && !f.synAt.IsZero() && f.synRTT == 0 {
		f.synRTT = now.Sub(f.synAt)
		if f.synRTT <= 0 {
			f.synRTT = time.Microsecond
		}
	}
	if flags&tcpACK != 0 {
		for i := range f.pending {
			p := &f.pending[i]
			if p.valid && seqLE(p.end, ack) {
				p.valid = false
				ms := float64(now.Sub(p.at).Microseconds()) / 1000
				if len(f.rtts) >= rttMax {
					f.rtts = f.rtts[1:]
				}
				f.rtts = append(f.rtts, ms)
			}
		}
	}
}

type flowJSON struct {
	Proto      string    `json:"proto"`
	Local      string    `json:"local"`
	Remote     string    `json:"remote"`
	BytesOut   uint64    `json:"bytes_out"`
	BytesIn    uint64    `json:"bytes_in"`
	PktsOut    uint64    `json:"pkts_out"`
	PktsIn     uint64    `json:"pkts_in"`
	FirstMs    int64     `json:"first_ms"`
	LastMs     int64     `json:"last_ms"`
	SynRTT     float64   `json:"syn_rtt_ms"`
	SynWaiting bool      `json:"syn_waiting"`
	SynRetries int       `json:"syn_retries"`
	RTTs       []float64 `json:"rtt_ms"`
	DataSegs   uint32    `json:"data_segs"`
	Retrans    uint32    `json:"retrans"`
	Fin        bool      `json:"fin"`
	Rst        bool      `json:"rst"`
}

// snapshot: все соединения с начала учёта (JSON для приложения).
func (t *flowTracker) snapshot() string {
	t.mu.Lock()
	out := struct {
		On      bool       `json:"on"`
		Started int64      `json:"started_ms"`
		Now     int64      `json:"now_ms"`
		Dropped uint64     `json:"dropped"`
		Flows   []flowJSON `json:"flows"`
	}{On: t.on.Load(), Started: t.started.UnixMilli(), Now: t.now().UnixMilli(), Dropped: t.dropped, Flows: make([]flowJSON, 0, len(t.flows))}
	for _, f := range t.flows {
		proto := "udp"
		if f.key.proto == protoTCP {
			proto = "tcp"
		}
		j := flowJSON{Proto: proto, Local: f.key.local.String(), Remote: f.key.remote.String(), BytesOut: f.bytesOut, BytesIn: f.bytesIn,
			PktsOut: f.pktsOut, PktsIn: f.pktsIn, FirstMs: f.first.UnixMilli(), LastMs: f.last.UnixMilli(), SynRetries: f.synRetries,
			RTTs: append([]float64(nil), f.rtts...), DataSegs: f.dataSegs, Retrans: f.retrans, Fin: f.fin, Rst: f.rst}
		if f.synRTT > 0 {
			j.SynRTT = float64(f.synRTT.Microseconds()) / 1000
		}
		j.SynWaiting = !f.synAt.IsZero() && f.synRTT == 0
		if j.RTTs == nil {
			j.RTTs = []float64{}
		}
		out.Flows = append(out.Flows, j)
	}
	t.mu.Unlock()
	b, err := json.Marshal(out)
	if err != nil {
		return `{"on":false,"flows":[]}`
	}
	return string(b)
}

// trackedTUN: TUN туннеля с учётом соединений. Read - пакеты от приложений (в туннель), Write - из туннеля к приложениям.
type trackedTUN struct {
	tun.Device
}

func (w *trackedTUN) Read(bufs [][]byte, sizes []int, offset int) (int, error) {
	n, err := w.Device.Read(bufs, sizes, offset)
	if n > 0 && tracker.on.Load() {
		for i := 0; i < n; i++ {
			tracker.observe(bufs[i][offset:offset+sizes[i]], true)
		}
	}
	return n, err
}

func (w *trackedTUN) Write(bufs [][]byte, offset int) (int, error) {
	if tracker.on.Load() {
		for _, b := range bufs {
			if len(b) > offset {
				tracker.observe(b[offset:], false)
			}
		}
	}
	return w.Device.Write(bufs, offset)
}

package main

import (
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"strings"
	"unicode"
)

func fieldText(value string) string {
	value = strings.ToValidUTF8(value, "")
	value = strings.Map(func(ch rune) rune {
		if unicode.IsControl(ch) || (ch >= 0x202a && ch <= 0x202e) || (ch >= 0x2066 && ch <= 0x2069) {
			return -1
		}
		return ch
	}, value)
	r := []rune(value)
	return strings.TrimSpace(string(r[:min(180, len(r))]))
}

// Recognize a TIFF header and visit only the standard image and camera IFDs.
// Offsets are relative to this bounded in-memory payload. Do not follow GPS,
// MakerNote, serial number, thumbnail, or arbitrary nested pointers.
func cameraTags(data []byte, out fields) int {
	data = bytes.TrimPrefix(data, []byte("Exif\x00\x00"))
	if len(data) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(data[:2]) {
	case "MM":
		order = binary.BigEndian
	case "II":
		order = binary.LittleEndian
	default:
		return 1
	}
	if order.Uint16(data[2:]) != 42 {
		return 1
	}
	next := int(order.Uint32(data[4:]))
	orientation := 1
	for n := 0; n < 2 && next >= 8 && next <= len(data)-2; n++ {
		pos := next
		next = 0
		count := int(order.Uint16(data[pos:]))
		pos += 2
		if count > (len(data)-pos)/12 || count > 2048 {
			break
		}
		for range count {
			f := data[pos : pos+12]
			pos += 12
			tag, typ, num := order.Uint16(f), order.Uint16(f[2:]), int(order.Uint32(f[4:]))
			unit := 0
			switch typ {
			case 2:
				unit = 1
			case 3:
				unit = 2
			case 4:
				unit = 4
			case 5, 10:
				unit = 8
			default:
				continue
			}
			if num < 1 || num > 512 {
				continue
			}
			v := f[8:]
			if num*unit > 4 {
				at := int(order.Uint32(v))
				if at < 8 || at > len(data)-num*unit {
					continue
				}
				v = data[at:]
			}
			v = v[:num*unit]
			if typ == 2 {
				str := fieldText(string(bytes.TrimRight(v, "\x00")))
				if str == "" {
					continue
				}
				switch tag {
				case 0x010f:
					out["make"] = str
				case 0x0110:
					out["model"] = str
				case 0x0131:
					out["software"] = str
				case 0x9003:
					out["taken"] = str
				case 0x9004:
					if out["taken"] == nil {
						out["taken"] = str
					}
				case 0x9011:
					out["zone"] = str
				case 0xa433:
					out["lensMake"] = str
				case 0xa434:
					out["lens"] = str
				}
				continue
			}
			if typ == 3 || typ == 4 {
				x := int(order.Uint16(v))
				if typ == 4 {
					x = int(order.Uint32(v))
				}
				switch tag {
				case 0x8769:
					if n == 0 && typ == 4 && num == 1 {
						next = x
					}
				case 0x0112:
					if x >= 1 && x <= 8 {
						orientation = x
					}
				case 0x8827, 0x8833:
					if x > 0 {
						out["iso"] = x
					}
				case 0xa405:
					if x > 0 {
						out["equiv"] = x
					}
				case 0x9209:
					out["flash"] = x&1 == 1
				case 0xa403:
					if x <= 1 {
						out["whiteAuto"] = x == 0
					}
				case 0xa001:
					if x == 1 {
						out["color"] = "sRGB"
					}
				}
				continue
			}
			a, b := order.Uint32(v), order.Uint32(v[4:])
			if b == 0 {
				continue
			}
			x := float64(a) / float64(b)
			if typ == 10 {
				x = float64(int32(a)) / float64(int32(b))
			}
			switch tag {
			case 0x829a:
				if x > 0 {
					out["exposure"] = x
				}
			case 0x829d:
				if x > 0 {
					out["aperture"] = x
				}
			case 0x920a:
				if x > 0 {
					out["focal"] = x
				}
			case 0x9204:
				if math.Abs(x) < 100 {
					out["bias"] = x
				}
			case 0x9201:
				if out["exposure"] == nil && math.Abs(x) < 40 {
					out["exposure"] = math.Exp2(-x)
				}
			case 0x9202:
				if out["aperture"] == nil && math.Abs(x) < 40 {
					out["aperture"] = math.Exp2(x / 2)
				}
			}
		}
	}
	return orientation
}

// For PNG and WebP use chunk lengths, not a search for an Exif signature
// inside compressed data. Skip large pixel chunks without decoding them.
func chunkEXIF(r io.ReaderAt, length int64, webp bool) []byte {
	var buf [8]byte
	pos := int64(8)
	if webp {
		pos = 12
	}
	for range 128 {
		if pos > length-8 {
			return nil
		}
		if _, err := r.ReadAt(buf[:], pos); err != nil {
			return nil
		}
		name, n := string(buf[4:]), int64(binary.BigEndian.Uint32(buf[:4]))
		extra := int64(4)
		if webp {
			name = string(buf[:4])
			n = int64(binary.LittleEndian.Uint32(buf[4:]))
			extra = n % 2
		}
		pos += 8
		if n > length-pos {
			return nil
		}
		if (webp && name == "EXIF") || (!webp && name == "eXIf") {
			if n > 1<<20 {
				return nil
			}
			data := make([]byte, n)
			if _, err := r.ReadAt(data, pos); err == nil {
				return data
			}
			return nil
		}
		pos += n + extra
	}
	return nil
}

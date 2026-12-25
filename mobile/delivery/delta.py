"""VDP1: copy unchanged compressed ZIP payloads verbatim, including native libraries."""
import hashlib
import io
import struct
import zipfile


def spans(apk):
    with zipfile.ZipFile(io.BytesIO(apk)) as archive:
        for info in sorted(archive.infolist(), key=lambda i: i.header_offset):
            if info.compress_size < 128:
                continue
            name, extra = struct.unpack_from('<HH', apk, info.header_offset + 26)
            start = info.header_offset + 30 + name + extra
            end = start + info.compress_size
            if end > len(apk):
                raise ValueError('Bad ZIP offset')
            yield info.filename, start, end


def make_delta(old, new):
    # Keep headers, padding, APK signing block and central directory exactly as signed.
    offsets = {name: (start, end) for name, start, end in spans(old)}
    before, after = memoryview(old), memoryview(new)
    patch = io.BytesIO()
    patch.write(b'VDP1' + hashlib.sha256(old).digest())
    cursor = 0
    for name, start, end in spans(new):
        if start < cursor or name not in offsets:
            continue
        left, right = offsets[name]
        if before[left:right] != after[start:end]:
            continue
        if start > cursor:
            patch.write(struct.pack('>ii', -1, start - cursor))
            patch.write(after[cursor:start])
        patch.write(struct.pack('>ii', left, end - start))
        cursor = end
    if cursor < len(new):
        patch.write(struct.pack('>ii', -1, len(new) - cursor))
        patch.write(after[cursor:])
    return patch.getvalue()

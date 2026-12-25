package com.vampn.update;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ApkDelta {
    private static final String CHANNEL = "https://share.litewms.ru/vampn-ota/v_ease_lo/";
    private static final Pattern TARGET = Pattern.compile(Pattern.quote(CHANNEL) + "([1-9][0-9]{0,7})\\.apk");
    private static final Pattern SOURCE = Pattern.compile("0\\.1\\.([1-9][0-9]{0,7})-veaselo");

    static boolean tryDownload(String url, String version, File installed, File part,
                               long size, String sha256) {
        Matcher from = SOURCE.matcher(version), to = TARGET.matcher(url);
        if (!from.matches() || !to.matches() || !sha256.matches("[0-9a-f]{64}")
                || Integer.parseInt(from.group(1)) >= Integer.parseInt(to.group(1))) return false;
        HttpURLConnection conn = null;
        try {
            byte[] expected = new byte[32];
            for (int i = 0; i < expected.length; i++)
                expected[i] = (byte) Integer.parseInt(sha256.substring(i * 2, i * 2 + 2), 16);
            URL patch = new URL(CHANNEL + from.group(1) + "-" + to.group(1) + ".vdp");
            conn = (HttpURLConnection) patch.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(30000);
            if (conn.getResponseCode() != 200) return false;
            try (InputStream input = conn.getInputStream()) {
                apply(installed, input, conn.getContentLength(), part, size, expected);
            }
            return true;
        } catch (IOException e) {
            part.delete();
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e);
        }
    }

    // VDP1, source SHA-256, then pairs of signed big-endian offset and length.
    // Offset -1 means literal data. Never unpack or execute content from the patch.
    static void apply(File installed, InputStream input, long length, File output,
                      long size, byte[] expected) throws IOException {
        if (length < 44 || length >= size || size > 512L * 1024 * 1024)
            throw new IOException("Invalid delta length");
        DataInputStream in = new DataInputStream(new BufferedInputStream(input));
        if (in.readInt() != 0x56445031) throw new IOException("Invalid delta header");
        byte[] base = new byte[32], buffer = new byte[65536];
        in.readFully(base);
        MessageDigest digest = sha256();
        try (RandomAccessFile source = new RandomAccessFile(installed, "r")) {
            int count;
            while ((count = source.read(buffer)) != -1) digest.update(buffer, 0, count);
            if (!MessageDigest.isEqual(base, digest.digest())) throw new IOException("Wrong base APK");
            long remaining = length - 36, written = 0;
            int commands = 0;
            try (OutputStream out = new DigestOutputStream(
                    new BufferedOutputStream(new FileOutputStream(output)), digest)) {
                while (remaining > 0) {
                    if (remaining < 8 || ++commands > 150000) throw new IOException("Invalid commands");
                    int offset = in.readInt(), bytes = in.readInt();
                    remaining -= 8;
                    if (bytes <= 0 || bytes > size - written || offset < -1)
                        throw new IOException("Invalid range");
                    if (offset == -1) {
                        if (bytes > remaining) throw new IOException("Short literal");
                        remaining -= bytes;
                    } else {
                        if ((long) offset + bytes > source.length()) throw new IOException("Bad offset");
                        source.seek(offset);
                    }
                    written += bytes;
                    while (bytes > 0) {
                        int n = Math.min(buffer.length, bytes);
                        if (offset == -1) in.readFully(buffer, 0, n);
                        else source.readFully(buffer, 0, n);
                        out.write(buffer, 0, n);
                        bytes -= n;
                    }
                }
            }
            if (written != size || in.read() != -1 || !MessageDigest.isEqual(expected, digest.digest()))
                throw new IOException("Invalid restored APK");
        }
    }
}

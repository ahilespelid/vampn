package com.vampn.update;

import java.io.*;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;

public class DeltaCheck {
    public static void main(String[] args) throws Exception {
        File old = new File("old"), next = new File("new"), out = new File("restored");
        byte[] patch = Files.readAllBytes(new File("delta").toPath());
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(next.toPath()));
        for (int i = 0; i < 6; i++) {
            byte[] data = Arrays.copyOf(patch, patch.length - (i == 1 ? 1 : 0));
            if (i == 2) data[data.length - 1] ^= 1;
            if (i == 3) Arrays.fill(data, 40, 44, (byte) 127);
            try {
                ApkDelta.apply(i == 4 ? next : old, new ByteArrayInputStream(data), data.length,
                               out, next.length() + (i == 5 ? 1 : 0), hash);
                if (i != 0 || !Arrays.equals(Files.readAllBytes(next.toPath()), Files.readAllBytes(out.toPath())))
                    throw new AssertionError("Unexpected output: " + i);
            } catch (IOException expected) {
                if (i == 0) throw expected;
            }
        }
    }
}

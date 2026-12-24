package org.amnezia.awg;

import androidx.annotation.Nullable;

public class GoBackend {
    @Nullable
    public static native String awgGetConfig(int handle);

    public static native int awgGetSocketV4(int handle);

    public static native int awgGetSocketV6(int handle);

    public static native void awgTurnOff(int handle);

    public static native int awgTurnOn(String ifName, int tunFd, String settings);

    // Borrows tunFd; native code duplicates it before returning.
    public static native int awgTurnOnApps(int tunFd, String settings, Object callbacks);

    public static native String awgVersion();

    // vampn: учёт соединений в туннеле для «тестировать VPN» (tools/libwg-go/flowtrack.go)
    public static native void awgTrackStart();

    public static native void awgTrackStop();

    @Nullable
    public static native String awgTrackSnapshot();
}

/*
 * Copyright © 2017-2023 WireGuard LLC. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package org.amnezia.awg.backend;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.system.OsConstants;
import android.util.Log;

import org.amnezia.awg.backend.BackendException.Reason;
import org.amnezia.awg.backend.Tunnel.State;
import org.amnezia.awg.util.SharedLibraryLoader;
import org.amnezia.awg.config.Config;
import org.amnezia.awg.config.InetEndpoint;
import org.amnezia.awg.config.InetNetwork;
import org.amnezia.awg.config.Peer;
import org.amnezia.awg.crypto.Key;
import org.amnezia.awg.crypto.KeyFormatException;
import org.amnezia.awg.util.NonNullForAll;

import org.json.JSONArray;
import org.json.JSONObject;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import androidx.annotation.Keep;
import androidx.annotation.Nullable;
import androidx.collection.ArraySet;

import static org.amnezia.awg.GoBackend.*;

/**
 * Implementation of {@link Backend} that uses the amneziawg-go userspace implementation to provide
 * AmneziaWG tunnels.
 */
@NonNullForAll
public final class GoBackend implements Backend {
    private static final int DNS_RESOLUTION_RETRIES = 10;
    private static final String TAG = "AmneziaWG/GoBackend";
    @Nullable private static AlwaysOnCallback alwaysOnCallback;
    private static volatile GhettoCompletableFuture<VpnService> vpnService = new GhettoCompletableFuture<>();
    private final Context context;
    @Nullable private Config currentConfig;
    @Nullable private volatile Tunnel currentTunnel;
    private volatile int currentTunnelHandle = -1;
    @Nullable private volatile Thread statusThread;
    @Nullable private StatusCallback statusCallback;
    private Map<Integer, Integer> uidRoutes = Collections.emptyMap();
    private List<Config> extraConfigs = Collections.emptyList();

    /** Configure while DOWN. -1 drops a UID; positive values index extraConfigs from one. */
    public synchronized void setAppRoutes(final Map<Integer, Integer> uidRoutes,
                                          final List<Config> extraConfigs) {
        if (currentTunnelHandle != -1)
            throw new IllegalStateException("Set app routes while DOWN");
        final Map<Integer, Integer> routes = new HashMap<>(uidRoutes);
        final List<Config> configs = routes.isEmpty() ? Collections.emptyList() : new ArrayList<>(extraConfigs);
        if (!routes.isEmpty() && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q)
            throw new UnsupportedOperationException("App routes require Android 10");
        for (final Map.Entry<Integer, Integer> rule : routes.entrySet()) {
            final int index = rule.getValue();
            if (rule.getKey() < 0 || index < -1 || index == 0 || index > configs.size())
                throw new IllegalArgumentException("Invalid UID route");
        }
        this.uidRoutes = routes;
        this.extraConfigs = configs;
    }

    @Keep
    private static final class AppCallbacks {
        private final VpnService service;
        private final ConnectivityManager manager;

        AppCallbacks(final VpnService service) {
            this.service = service;
            manager = service.getSystemService(ConnectivityManager.class);
            if (manager == null)
                throw new IllegalStateException("ConnectivityManager unavailable");
        }

        private static InetSocketAddress socket(final int address, final int port) throws UnknownHostException {
            final byte[] bytes = ByteBuffer.allocate(4).putInt(address).array();
            return new InetSocketAddress(InetAddress.getByAddress(bytes), port);
        }

        public int ownerUid(final int protocol, final int src, final int sport, final int dst, final int dport) {
            try {
                return manager.getConnectionOwnerUid(protocol, socket(src, sport), socket(dst, dport));
            } catch (final RuntimeException | UnknownHostException ignored) {
                return -1;
            }
        }

        public boolean protectSocket(final int fd) {
            return service.protect(fd);
        }
    }

    private String appSettings(final List<Config> configs, final int mtu) throws Exception {
        final JSONObject routes = new JSONObject();
        for (final Map.Entry<Integer, Integer> rule : uidRoutes.entrySet())
            routes.put(rule.getKey().toString(), rule.getValue().intValue());
        final JSONArray devices = new JSONArray();
        final Set<Key> keys = new HashSet<>();
        for (final Config config : configs) {
            if (!keys.add(config.getInterface().getKeyPair().getPublicKey()))
                throw new IllegalArgumentException("Duplicate AWG client key");
            InetAddress local = null;
            for (final InetNetwork addr : config.getInterface().getAddresses()) {
                if (!(addr.getAddress() instanceof Inet4Address))
                    continue;
                if (local != null)
                    throw new IllegalArgumentException("Multiple IPv4 addresses");
                local = addr.getAddress();
            }
            if (local == null || local.isAnyLocalAddress() || local.isMulticastAddress())
                throw new IllegalArgumentException("App routes require a unicast IPv4 address");
            final String settings = config.toAwgUserspaceString();
            if (!settings.contains("\nendpoint="))
                throw new IllegalArgumentException("Missing AWG endpoint");
            devices.put(new JSONObject().put("IP", ByteBuffer.wrap(local.getAddress()).getInt() & 0xffffffffL)
                    .put("Settings", settings));
        }
        return new JSONObject().put("MTU", mtu).put("Routes", routes).put("Configs", devices).toString();
    }

    /**
     * Public constructor for GoBackend.
     *
     * @param context An Android {@link Context}
     */
    public GoBackend(final Context context) {
        SharedLibraryLoader.loadSharedLibrary(context, "wg-go");
        this.context = context;
    }

    /**
     * Set a {@link AlwaysOnCallback} to be invoked when {@link VpnService} is started by the
     * system's Always-On VPN mode.
     *
     * @param cb Callback to be invoked
     */
    public static void setAlwaysOnCallback(final AlwaysOnCallback cb) {
        alwaysOnCallback = cb;
    }



    /**
     * Method to get the names of running tunnels.
     *
     * @return A set of string values denoting names of running tunnels.
     */
    @Override
    public Set<String> getRunningTunnelNames() {
        if (currentTunnel != null) {
            final Set<String> runningTunnels = new ArraySet<>();
            runningTunnels.add(currentTunnel.getName());
            return runningTunnels;
        }
        return Collections.emptySet();
    }

    /**
     * Get the associated {@link State} for a given {@link Tunnel}.
     *
     * @param tunnel The tunnel to examine the state of.
     * @return {@link State} associated with the given tunnel.
     */
    @Override
    public State getState(final Tunnel tunnel) {
        return currentTunnel == tunnel ? State.UP : State.DOWN;
    }

    /**
     * Get the associated {@link Statistics} for a given {@link Tunnel}.
     *
     * @param tunnel The tunnel to retrieve statistics for.
     * @return {@link Statistics} associated with the given tunnel.
     */
    @Override
    public Statistics getStatistics(final Tunnel tunnel) {
        final Statistics stats = new Statistics();
        if (tunnel != currentTunnel || currentTunnelHandle == -1)
            return stats;
        final String config = awgGetConfig(currentTunnelHandle);
        if (config == null)
            return stats;
        Key key = null;
        long rx = 0;
        long tx = 0;
        long latestHandshakeMSec = 0;
        for (final String line : config.split("\\n")) {
            if (line.startsWith("public_key=")) {
                if (key != null)
                    stats.add(key, rx, tx, latestHandshakeMSec);
                rx = 0;
                tx = 0;
                latestHandshakeMSec = 0;
                try {
                    key = Key.fromHex(line.substring(11));
                } catch (final KeyFormatException ignored) {
                    key = null;
                }
            } else if (line.startsWith("rx_bytes=")) {
                if (key == null)
                    continue;
                try {
                    rx = Long.parseLong(line.substring(9));
                } catch (final NumberFormatException ignored) {
                    rx = 0;
                }
            } else if (line.startsWith("tx_bytes=")) {
                if (key == null)
                    continue;
                try {
                    tx = Long.parseLong(line.substring(9));
                } catch (final NumberFormatException ignored) {
                    tx = 0;
                }
            } else if (line.startsWith("last_handshake_time_sec=")) {
                if (key == null)
                    continue;
                try {
                    latestHandshakeMSec += Long.parseLong(line.substring(24)) * 1000;
                } catch (final NumberFormatException ignored) {
                    latestHandshakeMSec = 0;
                }
            } else if (line.startsWith("last_handshake_time_nsec=")) {
                if (key == null)
                    continue;
                try {
                    latestHandshakeMSec += Long.parseLong(line.substring(25)) / 1000000;
                } catch (final NumberFormatException ignored) {
                    latestHandshakeMSec = 0;
                }
            }
        }
        if (key != null)
            stats.add(key, rx, tx, latestHandshakeMSec);
        return stats;
    }


    /**
     * Get the last handshake time for a given {@link Tunnel}.
     *
     * @param tunnel The tunnel to retrieve the last handshake time for.
     * @return Last handshake time in seconds (>=0), -1 if no handshake found, -2 on error, -3 if tunnel not active.
     */
    @Override
    public long getLastHandshake(final Tunnel tunnel) {
        if (tunnel != currentTunnel || currentTunnelHandle == -1)
            return -3; // Tunnel not active
        final String config = awgGetConfig(currentTunnelHandle);
        if (config == null) {
            Log.e(TAG, "Failed to get tunnel config");
            return -2;
        }

        for (final String line : config.split("\\n")) {
            if (line.startsWith("last_handshake_time_sec=")) {
                try {
                    return Long.parseLong(line.substring(24));
                } catch (final NumberFormatException ignored) {
                    Log.e(TAG, "Failed to parse last_handshake_time_sec");
                    return -2;
                }
            }
        }

        Log.e(TAG, "Failed to get last_handshake_time_sec");
        return -1;
    }

    /**
     * Set a callback to be notified when connection status changes.
     *
     * @param callback The callback to invoke on status change
     */
    public void setStatusCallback(@Nullable final StatusCallback callback) {
        this.statusCallback = callback;
    }

    /**
     * Launch a background thread to poll handshake status and determine connection state.
     * This is called after tunnel creation to wait for the first successful handshake.
     */
    private void launchStatusJob() {
        stopStatusJob();
        Log.d(TAG, "Launch status job");
        statusThread = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) {
                final long lastHandshake = getLastHandshake(currentTunnel);

                // Check if tunnel is no longer active (race condition protection)
                if (lastHandshake == -3L) {
                    Log.d(TAG, "Tunnel is no longer active, stopping status job");
                    break;
                }

                // 0 means no handshake yet, wait and retry
                if (lastHandshake == 0L) {
                    try {
                        Thread.sleep(1000);
                    } catch (final InterruptedException e) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                    continue;
                }

                // Only positive handshake time indicates successful connection
                // -1 may be returned if unable to parse output (doesn't mean no connection)
                // -2 indicates command execution error (also doesn't mean no connection)
                if (lastHandshake > 0L) {
                    if (statusCallback != null) {
                        statusCallback.onStatusChanged(true);
                    }
                    break;
                }

                // For -1 or -2, retry after delay instead of reporting disconnected
                try {
                    Thread.sleep(1000);
                } catch (final InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            if (statusThread == Thread.currentThread())
                statusThread = null;
        }, "StatusJob");
        statusThread.start();
    }

    /**
     * Stop the status polling thread if running.
     */
    private void stopStatusJob() {
        final Thread thread = statusThread;
        statusThread = null;
        if (thread != null)
            thread.interrupt();
    }

    /**
     * Get the version of the underlying amneziawg-go library.
     *
     * @return {@link String} value of the version of the amneziawg-go library.
     */
    @Override
    public String getVersion() {
        return awgVersion();
    }

    /**
     * Change the state of a given {@link Tunnel}, optionally applying a given {@link Config}.
     *
     * @param tunnel The tunnel to control the state of.
     * @param state  The new state for this tunnel. Must be {@code UP}, {@code DOWN}, or
     *               {@code TOGGLE}.
     * @param config The configuration for this tunnel, may be null if state is {@code DOWN}.
     * @return {@link State} of the tunnel after state changes are applied.
     * @throws Exception Exception raised while changing tunnel state.
     */
    @Override
    public synchronized State setState(final Tunnel tunnel, State state, @Nullable final Config config) throws Exception {
        final State originalState = getState(tunnel);

        if (state == State.TOGGLE)
            state = originalState == State.UP ? State.DOWN : State.UP;
        if (state == originalState && tunnel == currentTunnel && config == currentConfig)
            return originalState;
        if (state == State.UP) {
            final Config originalConfig = currentConfig;
            final Tunnel originalTunnel = currentTunnel;
            if (currentTunnel != null)
                setStateInternal(currentTunnel, null, State.DOWN);
            try {
                setStateInternal(tunnel, config, state);
            } catch (final Exception e) {
                if (currentTunnelHandle != -1) {
                    stopStatusJob();
                    awgTurnOff(currentTunnelHandle);
                    currentTunnelHandle = -1;
                    currentConfig = null;
                    currentTunnel = null;
                }
                if (originalTunnel != null)
                    setStateInternal(originalTunnel, originalConfig, State.UP);
                else {
                    extraConfigs = Collections.emptyList();
                    stopOwnedService();
                }
                throw e;
            }
        } else if (state == State.DOWN && tunnel == currentTunnel) {
            setStateInternal(tunnel, null, State.DOWN);
            extraConfigs = Collections.emptyList();
        }
        return getState(tunnel);
    }

    private void setStateInternal(final Tunnel tunnel, @Nullable final Config config, final State state)
            throws Exception {
        Log.i(TAG, "Bringing tunnel " + tunnel.getName() + ' ' + state);

        if (state == State.UP) {
            if (config == null)
                throw new BackendException(Reason.TUNNEL_MISSING_CONFIG);

            if (VpnService.prepare(context) != null)
                throw new BackendException(Reason.VPN_NOT_AUTHORIZED);

            final VpnService service;
            if (!vpnService.isDone()) {
                Log.d(TAG, "Requesting to start VpnService");
                context.startService(new Intent(context, VpnService.class));
            }

            try {
                service = vpnService.get(2, TimeUnit.SECONDS);
            } catch (final TimeoutException e) {
                final Exception be = new BackendException(Reason.UNABLE_TO_START_VPN);
                be.initCause(e);
                throw be;
            }
            service.setOwner(this);

            if (currentTunnelHandle != -1) {
                Log.w(TAG, "Tunnel already up");
                return;
            }


            final boolean routed = !uidRoutes.isEmpty();
            final List<Config> configs = new ArrayList<>();
            configs.add(config);
            configs.addAll(extraConfigs);
            final List<Peer> peers = new ArrayList<>();
            int mtu = config.getInterface().getMtu().orElse(1280);
            for (final Config item : configs) {
                peers.addAll(item.getPeers());
                mtu = Math.min(mtu, item.getInterface().getMtu().orElse(mtu));
            }
            dnsRetry: for (int i = 0; i < DNS_RESOLUTION_RETRIES; ++i) {
                // Pre-resolve IPs so they're cached when building the userspace string
                for (final Peer peer : peers) {
                    final InetEndpoint ep = peer.getEndpoint().orElse(null);
                    if (ep == null)
                        continue;
                    if (ep.getResolved().orElse(null) == null) {
                        if (i < DNS_RESOLUTION_RETRIES - 1) {
                            Log.w(TAG, "DNS host \"" + ep.getHost() + "\" failed to resolve; trying again");
                            Thread.sleep(1000);
                            continue dnsRetry;
                        } else
                            throw new BackendException(Reason.DNS_RESOLUTION_FAILURE, ep.getHost());
                    }
                }
                break;
            }

            // Build config
            final String goConfig = routed ? appSettings(configs, mtu) : config.toAwgUserspaceString();

            // Create the vpn tunnel with android API
            final VpnService.Builder builder = service.getBuilder();
            builder.setSession(tunnel.getName());

            for (final String excludedApplication : config.getInterface().getExcludedApplications())
                builder.addDisallowedApplication(excludedApplication);

            for (final String includedApplication : config.getInterface().getIncludedApplications())
                builder.addAllowedApplication(includedApplication);

            for (final InetNetwork addr : config.getInterface().getAddresses())
                if (!routed || addr.getAddress() instanceof Inet4Address)
                    builder.addAddress(addr.getAddress(), addr.getMask());

            for (final InetAddress addr : config.getInterface().getDnsServers())
                if (!routed || addr instanceof Inet4Address)
                    builder.addDnsServer(addr.getHostAddress());

            for (final String dnsSearchDomain : config.getInterface().getDnsSearchDomains())
                builder.addSearchDomain(dnsSearchDomain);

            if (routed) {
                // Capture all IPv4, even for split AllowedIPs. Each AWG device
                // enforces its own prefixes. Leave IPv6 blocked by VpnService.
                builder.addRoute("0.0.0.0", 0);
            } else {
                boolean sawDefaultRoute = false;
                for (final Peer peer : config.getPeers()) {
                    for (final InetNetwork addr : peer.getAllowedIps()) {
                        if (addr.getMask() == 0)
                            sawDefaultRoute = true;
                        builder.addRoute(addr.getAddress(), addr.getMask());
                    }
                }
                if (!(sawDefaultRoute && config.getPeers().size() == 1)) {
                    builder.allowFamily(OsConstants.AF_INET);
                    builder.allowFamily(OsConstants.AF_INET6);
                }
            }

            builder.setMtu(mtu);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                builder.setMetered(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                service.setUnderlyingNetworks(null);

            builder.setBlocking(true);
            try (final ParcelFileDescriptor tun = builder.establish()) {
                if (tun == null)
                    throw new BackendException(Reason.TUN_CREATION_ERROR);
                Log.d(TAG, "Go backend " + awgVersion());
                final int handle = routed
                        ? awgTurnOnApps(tun.getFd(), goConfig, new AppCallbacks(service))
                        : awgTurnOn(tunnel.getName(), tun.detachFd(), goConfig);
                if (handle < 0)
                    throw new BackendException(Reason.GO_ACTIVATION_ERROR_CODE, handle);
                currentTunnelHandle = handle;
            }

            currentTunnel = tunnel;
            currentConfig = config;

            if (!routed) {
                service.protect(awgGetSocketV4(currentTunnelHandle));
                service.protect(awgGetSocketV6(currentTunnelHandle));
            }

            launchStatusJob();
        } else {
            if (currentTunnelHandle == -1) {
                Log.w(TAG, "Tunnel already down");
                return;
            }
            stopStatusJob();
            int handleToClose = currentTunnelHandle;
            currentTunnel = null;
            currentTunnelHandle = -1;
            currentConfig = null;
            awgTurnOff(handleToClose);
            stopOwnedService();
        }

        tunnel.onStateChange(state);
    }

    private void stopOwnedService() {
        final VpnService service = vpnService.completion.peek();
        if (service == null || service.owner != this)
            return;
        // A following UP must not reuse a service awaiting onDestroy.
        service.stopping = true;
        service.owner = null;
        vpnService = vpnService.newIncompleteFuture();
        service.stopSelf();
    }

    /**
     * Callback for {@link GoBackend} that is invoked when {@link VpnService} is started by the
     * system's Always-On VPN mode.
     */
    public interface AlwaysOnCallback {
        void alwaysOnTriggered();
    }

    // TODO: When we finally drop API 21 and move to API 24, delete this and replace with the ordinary CompletableFuture.
    private static final class GhettoCompletableFuture<V> {
        private final LinkedBlockingQueue<V> completion = new LinkedBlockingQueue<>(1);
        private final FutureTask<V> result = new FutureTask<>(completion::peek);

        public boolean complete(final V value) {
            final boolean offered = completion.offer(value);
            if (offered)
                result.run();
            return offered;
        }

        public V get() throws ExecutionException, InterruptedException {
            return result.get();
        }

        public V get(final long timeout, final TimeUnit unit) throws ExecutionException, InterruptedException, TimeoutException {
            return result.get(timeout, unit);
        }

        public boolean isDone() {
            return !completion.isEmpty();
        }

        public GhettoCompletableFuture<V> newIncompleteFuture() {
            return new GhettoCompletableFuture<>();
        }
    }

    /**
     * {@link android.net.VpnService} implementation for {@link GoBackend}
     */
    public static class VpnService extends android.net.VpnService {
        @Nullable private volatile GoBackend owner;
        private volatile boolean stopping;

        public Builder getBuilder() {
            return new Builder();
        }

        @Override
        public void onCreate() {
            vpnService.complete(this);
            super.onCreate();
        }

        @Override
        public void onDestroy() {
            final GoBackend backend = owner;
            if (backend != null) {
                synchronized (backend) {
                    final Tunnel tunnel = backend.currentTunnel;
                    if (owner == backend && tunnel != null) {
                        backend.stopStatusJob();
                        if (backend.currentTunnelHandle != -1)
                            awgTurnOff(backend.currentTunnelHandle);
                        backend.currentTunnel = null;
                        backend.currentTunnelHandle = -1;
                        backend.currentConfig = null;
                        backend.extraConfigs = Collections.emptyList();
                        tunnel.onStateChange(State.DOWN);
                    }
                }
            }
            if (!stopping)
                vpnService = vpnService.newIncompleteFuture();
            super.onDestroy();
        }

        @Override
        public int onStartCommand(@Nullable final Intent intent, final int flags, final int startId) {
            if (stopping)
                return START_NOT_STICKY;
            vpnService.complete(this);
            if (intent == null || intent.getComponent() == null || !intent.getComponent().getPackageName().equals(getPackageName())) {
                Log.d(TAG, "Service started by Always-on VPN feature");
                if (alwaysOnCallback != null)
                    alwaysOnCallback.alwaysOnTriggered();
            }
            return super.onStartCommand(intent, flags, startId);
        }

        public void setOwner(final GoBackend owner) {
            this.owner = owner;
        }
    }
}

package com.ferro.fitness;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.Granularity;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;

public class VeloxGpsService extends Service implements LocationListener {

    public static final String PREFS_GPS = "velox_bg_gps_prefs";
    public static final String ACTION_START = "VELOX_GPS_START";
    public static final String ACTION_PAUSE = "VELOX_GPS_PAUSE";
    public static final String ACTION_RESUME = "VELOX_GPS_RESUME";
    public static final String ACTION_STOP = "VELOX_GPS_STOP";
    public static final String ACTION_WARMUP = "VELOX_GPS_WARMUP";
    public static final String ACTION_STOP_WARMUP = "VELOX_GPS_STOP_WARMUP";

    private static final String CHANNEL_ID = "velox_gps_channel";
    private static final int NOTIF_ID = 8821;

    private FusedLocationProviderClient fusedClient;
    private LocationCallback fusedCallback;
    private LocationManager locationManager;
    private GnssStatus.Callback gnssCallback;
    private boolean usingFused = false;
    private boolean isWarmingUp = false;

    private int satUsed = 0;
    private int satTotal = 0;
    private boolean multiBand = false;
    private long lastElapsedNanos = 0;

    private PowerManager.WakeLock wakeLock;
    private Handler tickerHandler;
    private Runnable tickerRunnable;

    private boolean isRunning = false;
    private boolean isPaused = false;
    private String sport = "Run";
    private String runType = "Easy Run";
    private long startedAt = 0;
    private long elapsedMsBeforePause = 0;
    private long resumedAt = 0;

    private double distanceKm = 0;
    private double elevGain = 0;
    private Double smoothedAlt = null;
    private float lastAccuracy = 99f;
    private double currentSpeedKmh = 0;

    // 2D Accuracy-Adaptive Kalman Filter state
    private double kalmanLat = 0;
    private double kalmanLng = 0;
    private double kalmanVariance = -1;
    private long kalmanLastMs = 0;

    private Location lastFilteredLoc = null;
    private long lastMotionMs = 0;
    private final ArrayDeque<double[]> speedWindow = new ArrayDeque<>(); // [tsMs, distMeters]
    private final JSONArray pointsArr = new JSONArray();
    private final JSONArray splitsArr = new JSONArray();
    private int nextSplitKm = 1;
    private long lastSplitElapsedMs = 0;
    private Double lastSplitAlt = null;

    @Override
    public void onCreate() {
        super.onCreate();
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        tickerHandler = new Handler(Looper.getMainLooper());
        fusedCallback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult result) {
                for (Location loc : result.getLocations()) {
                    handleIncomingLocation(loc);
                }
            }
        };
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_START.equals(action)) {
            sport = intent.getStringExtra("sport");
            if (sport == null) sport = "Run";
            runType = intent.getStringExtra("runType");
            if (runType == null) runType = "Easy Run";
            startSession();
        } else if (ACTION_PAUSE.equals(action)) {
            pauseSession();
        } else if (ACTION_RESUME.equals(action)) {
            resumeSession();
        } else if (ACTION_STOP.equals(action)) {
            stopSession();
        } else if (ACTION_WARMUP.equals(action)) {
            if (!isRunning) {
                isWarmingUp = true;
                requestLocationUpdates();
            }
        } else if (ACTION_STOP_WARMUP.equals(action)) {
            if (isWarmingUp && !isRunning) {
                isWarmingUp = false;
                removeLocationUpdates();
            }
        }
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Keep foreground GPS alive when user swipes app from recents during active workout
        if (isRunning) {
            persistSnapshot(true);
            return;
        }
        super.onTaskRemoved(rootIntent);
    }

    @SuppressLint("MissingPermission")
    private void startSession() {
        isWarmingUp = false;
        isRunning = true;
        isPaused = false;
        startedAt = System.currentTimeMillis();
        elapsedMsBeforePause = 0;
        resumedAt = startedAt;
        distanceKm = 0;
        elevGain = 0;
        smoothedAlt = null;
        currentSpeedKmh = 0;
        kalmanVariance = -1;
        kalmanLastMs = 0;
        lastElapsedNanos = 0;
        lastFilteredLoc = null;
        lastMotionMs = startedAt;
        speedWindow.clear();
        nextSplitKm = 1;
        lastSplitElapsedMs = 0;
        lastSplitAlt = null;
        while (pointsArr.length() > 0) pointsArr.remove(0);
        while (splitsArr.length() > 0) splitsArr.remove(0);

        acquireWakeLock();
        int fgType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        ServiceCompat.startForeground(this, NOTIF_ID, buildNotification("00:00 · 0.00 km"), fgType);
        requestLocationUpdates();
        startTicker();
        persistSnapshot(true);
    }

    private void pauseSession() {
        if (!isRunning || isPaused) return;
        elapsedMsBeforePause = getElapsedMs();
        isPaused = true;
        currentSpeedKmh = 0;
        speedWindow.clear();
        removeLocationUpdates();
        updateNotification();
        persistSnapshot(true);
    }

    private void resumeSession() {
        if (!isRunning || !isPaused) return;
        isPaused = false;
        resumedAt = System.currentTimeMillis();
        kalmanVariance = -1; // Re-anchor cleanly without straight jump across pause
        lastFilteredLoc = null;
        speedWindow.clear();
        requestLocationUpdates();
        updateNotification();
        persistSnapshot(true);
    }

    private void stopSession() {
        if (isRunning && !isPaused) {
            elapsedMsBeforePause = getElapsedMs();
        }
        isRunning = false;
        isPaused = false;
        removeLocationUpdates();
        stopTicker();
        releaseWakeLock();
        persistSnapshot(false);
        stopForeground(true);
        stopSelf();
    }

    @SuppressLint("MissingPermission")
    private void requestLocationUpdates() {
        removeLocationUpdates();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && locationManager != null) {
            try {
                gnssCallback = new GnssStatus.Callback() {
                    @Override
                    public void onSatelliteStatusChanged(@NonNull GnssStatus status) {
                        int total = status.getSatelliteCount();
                        int used = 0;
                        boolean dual = false;
                        for (int i = 0; i < total; i++) {
                            if (status.usedInFix(i)) used++;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && status.hasCarrierFrequencyHz(i)) {
                                float freqMHz = status.getCarrierFrequencyHz(i) / 1_000_000f;
                                if (freqMHz > 1150f && freqMHz < 1230f) dual = true; // L5 / E5a / B2a band
                            }
                        }
                        satTotal = total;
                        satUsed = used;
                        multiBand = dual;
                    }
                };
                locationManager.registerGnssStatusCallback(gnssCallback, tickerHandler);
            } catch (Exception ignored) {}
        }

        // Simultaneous Fused + Raw Multi-GNSS GPS_PROVIDER for zero-lag hardware fixes
        try {
            LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 500L)
                .setMinUpdateIntervalMillis(500L)
                .setMaxUpdateDelayMillis(0L)
                .setMinUpdateDistanceMeters(0f)
                .setGranularity(Granularity.GRANULARITY_FINE)
                .setWaitForAccurateLocation(false)
                .build();
            fusedClient.requestLocationUpdates(req, fusedCallback, Looper.getMainLooper());
            usingFused = true;
        } catch (Exception ignored) {
            usingFused = false;
        }
        if (locationManager != null) {
            try {
                if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 500L, 0f, this, Looper.getMainLooper());
                }
            } catch (SecurityException ignored) {}
        }
    }

    private void removeLocationUpdates() {
        if (usingFused && fusedClient != null) {
            try { fusedClient.removeLocationUpdates(fusedCallback); } catch (Exception ignored) {}
        }
        if (locationManager != null) {
            try { locationManager.removeUpdates(this); } catch (Exception ignored) {}
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && gnssCallback != null) {
                try { locationManager.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
                gnssCallback = null;
            }
        }
    }

    private void startTicker() {
        stopTicker();
        tickerRunnable = new Runnable() {
            @Override
            public void run() {
                if (isRunning && !isPaused) {
                    if (System.currentTimeMillis() - lastMotionMs > 4500L) {
                        currentSpeedKmh = 0;
                    }
                    updateNotification();
                    persistSnapshot(true);
                }
                if (isRunning) tickerHandler.postDelayed(this, 1000L);
            }
        };
        tickerHandler.postDelayed(tickerRunnable, 1000L);
    }

    private void stopTicker() {
        if (tickerHandler != null && tickerRunnable != null) {
            tickerHandler.removeCallbacks(tickerRunnable);
        }
    }

    private long getElapsedMs() {
        if (!isRunning) return elapsedMsBeforePause;
        if (isPaused) return elapsedMsBeforePause;
        return elapsedMsBeforePause + (System.currentTimeMillis() - resumedAt);
    }

    @Override
    public void onLocationChanged(@NonNull Location loc) {
        handleIncomingLocation(loc);
    }

    private double maxSportSpeedKmh() {
        if ("Ride".equals(sport)) return 75.0;
        if ("Walk".equals(sport)) return 16.0;
        return 36.0;
    }

    private double processQStdDev() {
        if ("Ride".equals(sport)) return 9.5;
        if ("Walk".equals(sport)) return 2.6;
        return 6.5;
    }

    private void handleIncomingLocation(Location loc) {
        if (loc == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && loc.isMock()) return;
        float acc = loc.hasAccuracy() ? Math.max(2.0f, loc.getAccuracy()) : 99f;
        lastAccuracy = acc;

        // During pre-run warm-up, keep accuracy/satellite state fresh without recording
        if (isWarmingUp && !isRunning) {
            persistSnapshot(false);
            return;
        }
        if (!isRunning || isPaused) return;

        // Deduplicate dual Fused + GPS_PROVIDER updates using monotonic elapsedRealtimeNanos
        long nanos = loc.getElapsedRealtimeNanos();
        if (nanos > 0 && nanos <= lastElapsedNanos + 250_000_000L) {
            return;
        }
        if (nanos > 0) lastElapsedNanos = nanos;

        long nowMs = loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis();

        // Reject degraded cell/poor fixes once locked, unless stale > 12s
        long sinceLastMs = kalmanLastMs > 0 ? Math.max(0, nowMs - kalmanLastMs) : 0;
        if (pointsArr.length() > 0 && acc > (sinceLastMs > 12000L ? 34f : 24f)) {
            persistSnapshot(true);
            return;
        }
        if (pointsArr.length() == 0 && acc > 42f) {
            persistSnapshot(true);
            return;
        }

        // Outlier jump rejection before feeding Kalman filter
        if (lastFilteredLoc != null) {
            float[] rawDistArr = new float[1];
            Location.distanceBetween(lastFilteredLoc.getLatitude(), lastFilteredLoc.getLongitude(), loc.getLatitude(), loc.getLongitude(), rawDistArr);
            double rawDt = Math.max(0.5, (nowMs - kalmanLastMs) / 1000.0);
            double rawSpeedKmh = (rawDistArr[0] / rawDt) * 3.6;
            if (rawSpeedKmh > maxSportSpeedKmh() * 1.25 || (rawDistArr[0] > 45.0 && acc > 16f)) {
                return;
            }
        }

        // 2D Accuracy-Adaptive Kalman Filter
        if (kalmanVariance < 0) {
            kalmanLat = loc.getLatitude();
            kalmanLng = loc.getLongitude();
            kalmanVariance = acc * acc;
            kalmanLastMs = nowMs;
        } else {
            double dtSec = Math.max(0.2, (nowMs - kalmanLastMs) / 1000.0);
            double q = processQStdDev();
            kalmanVariance += dtSec * q * q;
            double k = kalmanVariance / (kalmanVariance + acc * acc);
            kalmanLat += k * (loc.getLatitude() - kalmanLat);
            kalmanLng += k * (loc.getLongitude() - kalmanLng);
            kalmanVariance = (1.0 - k) * kalmanVariance;
            kalmanLastMs = nowMs;
        }

        Location filtered = new Location(loc);
        filtered.setLatitude(kalmanLat);
        filtered.setLongitude(kalmanLng);

        boolean dopplerMoving = loc.hasSpeed() && loc.getSpeed() >= 0.45f;
        boolean dopplerStationary = loc.hasSpeed() && loc.getSpeed() < 0.35f && acc <= 18f;

        if (lastFilteredLoc != null) {
            double dMeters = lastFilteredLoc.distanceTo(filtered);
            double dtSec = Math.max(0.5, (nowMs - lastFilteredLoc.getTime()) / 1000.0);
            double instSpeedKmh = (dMeters / dtSec) * 3.6;

            // Stationary / micro-drift gate: ignore GNSS wander when standing still
            double minStepMeters = dopplerStationary ? Math.max(3.0, acc * 0.45) : 1.15;
            if (dMeters < minStepMeters || instSpeedKmh > maxSportSpeedKmh()) {
                if (dopplerStationary) currentSpeedKmh = 0;
                persistSnapshot(true);
                return;
            }

            lastMotionMs = System.currentTimeMillis();
            double dKm = dMeters / 1000.0;
            distanceKm += dKm;

            // 3-second rolling path speed + Doppler velocity fusion for instant Strava-grade pace
            long sysNow = System.currentTimeMillis();
            speedWindow.addLast(new double[]{ sysNow, dMeters });
            while (!speedWindow.isEmpty() && sysNow - speedWindow.peekFirst()[0] > 3000L) {
                speedWindow.removeFirst();
            }
            double winDist = 0;
            for (double[] item : speedWindow) winDist += item[1];
            double winSec = speedWindow.size() >= 2
                ? Math.max(1.0, (speedWindow.peekLast()[0] - speedWindow.peekFirst()[0]) / 1000.0)
                : dtSec;
            double pathSpeedKmh = (winDist / winSec) * 3.6;
            double dopplerKmh = dopplerMoving ? loc.getSpeed() * 3.6 : pathSpeedKmh;
            double targetSpeed = (dopplerMoving && acc <= 16f)
                ? (dopplerKmh * 0.75 + pathSpeedKmh * 0.25)
                : pathSpeedKmh;
            currentSpeedKmh = currentSpeedKmh > 0 ? (currentSpeedKmh * 0.25 + targetSpeed * 0.75) : targetSpeed;

            // EMA elevation smoothing with 1.5m hysteresis
            if (loc.hasAltitude()) {
                double rawAlt = loc.getAltitude();
                if (smoothedAlt == null) smoothedAlt = rawAlt;
                else {
                    double prevAlt = smoothedAlt;
                    smoothedAlt = prevAlt * 0.75 + rawAlt * 0.25;
                    double delta = smoothedAlt - prevAlt;
                    if (delta > 0.35 && delta < 12.0) elevGain += delta;
                }
            }

            if (distanceKm >= nextSplitKm) {
                long nowElapsed = getElapsedMs();
                long splitMs = Math.max(1000L, nowElapsed - lastSplitElapsedMs);
                double elevDelta = (lastSplitAlt != null && smoothedAlt != null) ? (smoothedAlt - lastSplitAlt) : 0;
                try {
                    JSONObject sp = new JSONObject();
                    sp.put("km", nextSplitKm);
                    sp.put("timeSec", Math.round(splitMs / 1000.0));
                    sp.put("paceSec", Math.round(splitMs / 1000.0));
                    sp.put("elevDelta", Math.round(elevDelta));
                    splitsArr.put(sp);
                } catch (Exception ignored) {}
                nextSplitKm++;
                lastSplitElapsedMs = nowElapsed;
                lastSplitAlt = smoothedAlt;
            }
        } else {
            lastMotionMs = System.currentTimeMillis();
            if (loc.hasAltitude()) {
                smoothedAlt = loc.getAltitude();
                lastSplitAlt = smoothedAlt;
            }
        }

        filtered.setTime(nowMs);
        lastFilteredLoc = filtered;
        try {
            JSONObject pt = new JSONObject();
            pt.put("lat", kalmanLat);
            pt.put("lng", kalmanLng);
            pt.put("alt", smoothedAlt != null ? Math.round(smoothedAlt * 10.0) / 10.0 : 0);
            pt.put("acc", Math.round(acc));
            pt.put("spd", Math.round(currentSpeedKmh * 10.0) / 10.0);
            pt.put("ts", System.currentTimeMillis());
            pointsArr.put(pt);
        } catch (Exception ignored) {}

        persistSnapshot(true);
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}
    @Override
    public void onProviderEnabled(@NonNull String provider) {}
    @Override
    public void onProviderDisabled(@NonNull String provider) {}

    private void persistSnapshot(boolean active) {
        try {
            JSONObject snap = new JSONObject();
            snap.put("active", active);
            snap.put("state", !active ? "idle" : (isPaused ? "paused" : "running"));
            snap.put("sport", sport);
            snap.put("runType", runType);
            snap.put("startedAt", startedAt);
            snap.put("durationSec", Math.round(getElapsedMs() / 1000.0));
            snap.put("distanceKm", Math.round(distanceKm * 1000.0) / 1000.0);
            snap.put("elevGain", Math.round(elevGain));
            snap.put("accuracy", Math.round(lastAccuracy));
            snap.put("satUsed", satUsed);
            snap.put("satTotal", satTotal);
            snap.put("multiBand", multiBand);
            snap.put("speedKmh", Math.round(currentSpeedKmh * 10.0) / 10.0);
            snap.put("splits", splitsArr);
            snap.put("points", pointsArr);

            SharedPreferences prefs = getSharedPreferences(PREFS_GPS, Context.MODE_PRIVATE);
            prefs.edit().putString("snapshot", snap.toString()).apply();
        } catch (Exception ignored) {}
    }

    private void updateNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        long sec = Math.round(getElapsedMs() / 1000.0);
        long m = sec / 60, s = sec % 60;
        String paceStr = "--'--\"";
        if (distanceKm > 0.04 && sec > 0) {
            long pSec = Math.round(sec / distanceKm);
            paceStr = (pSec / 60) + "'" + String.format("%02d", pSec % 60) + "\"";
        }
        String text = String.format("%02d:%02d · %.2f km · %s/km", m, s, distanceKm, paceStr);
        nm.notify(NOTIF_ID, buildNotification(text));
    }

    private Notification buildNotification(String text) {
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 10, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ferro)
            .setColor(0xFFFF5516)
            .setContentTitle("Velox GPS · " + runType + (isPaused ? " (Jeda)" : ""))
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(pi)
            .build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Velox Background GPS", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
    }

    private void acquireWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "velox:gps_lock");
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        removeLocationUpdates();
        stopTicker();
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

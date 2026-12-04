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
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

public class VeloxGpsService extends Service implements LocationListener {

    public static final String PREFS_GPS = "velox_bg_gps_prefs";
    public static final String ACTION_START = "VELOX_GPS_START";
    public static final String ACTION_PAUSE = "VELOX_GPS_PAUSE";
    public static final String ACTION_RESUME = "VELOX_GPS_RESUME";
    public static final String ACTION_STOP = "VELOX_GPS_STOP";

    private static final String CHANNEL_ID = "velox_gps_channel";
    private static final int NOTIF_ID = 8821;

    private LocationManager locationManager;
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
    private float lastAccuracy = 99f;
    private double currentSpeedKmh = 0;

    private Location lastValidLoc = null;
    private final JSONArray pointsArr = new JSONArray();
    private final JSONArray splitsArr = new JSONArray();
    private int nextSplitKm = 1;
    private long lastSplitElapsedMs = 0;
    private Double lastSplitAlt = null;

    @Override
    public void onCreate() {
        super.onCreate();
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        tickerHandler = new Handler(Looper.getMainLooper());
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
        }
        return START_STICKY;
    }

    @SuppressLint("MissingPermission")
    private void startSession() {
        isRunning = true;
        isPaused = false;
        startedAt = System.currentTimeMillis();
        elapsedMsBeforePause = 0;
        resumedAt = startedAt;
        distanceKm = 0;
        elevGain = 0;
        currentSpeedKmh = 0;
        lastValidLoc = null;
        nextSplitKm = 1;
        lastSplitElapsedMs = 0;
        lastSplitAlt = null;
        while (pointsArr.length() > 0) pointsArr.remove(0);
        while (splitsArr.length() > 0) splitsArr.remove(0);

        acquireWakeLock();
        startForeground(NOTIF_ID, buildNotification("00:00 · 0.00 km"));
        requestLocationUpdates();
        startTicker();
        persistSnapshot(true);
    }

    private void pauseSession() {
        if (!isRunning || isPaused) return;
        elapsedMsBeforePause = getElapsedMs();
        isPaused = true;
        removeLocationUpdates();
        updateNotification();
        persistSnapshot(true);
    }

    private void resumeSession() {
        if (!isRunning || !isPaused) return;
        isPaused = false;
        resumedAt = System.currentTimeMillis();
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
        if (locationManager == null) return;
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 1.5f, this, Looper.getMainLooper());
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 3000L, 5f, this, Looper.getMainLooper());
            }
        } catch (SecurityException ignored) {}
    }

    private void removeLocationUpdates() {
        if (locationManager != null) {
            try { locationManager.removeUpdates(this); } catch (Exception ignored) {}
        }
    }

    private void startTicker() {
        stopTicker();
        tickerRunnable = new Runnable() {
            @Override
            public void run() {
                if (isRunning && !isPaused) {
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
    public void onLocationChanged(Location loc) {
        if (!isRunning || isPaused || loc == null) return;
        float acc = loc.hasAccuracy() ? loc.getAccuracy() : 99f;
        lastAccuracy = acc;

        // Reject noisy cell/low-accuracy points when GPS is already locked
        if (pointsArr.length() > 0 && acc > 28f) return;
        if (pointsArr.length() == 0 && acc > 45f) return;

        if (lastValidLoc != null) {
            double dMeters = lastValidLoc.distanceTo(loc);
            double dtSec = Math.max(0.5, (loc.getTime() - lastValidLoc.getTime()) / 1000.0);
            double instSpeedKmh = (dMeters / dtSec) * 3.6;

            // Filter stationary GPS jitter (< 2.0m) or unrealistic spikes (> 55 km/h)
            if (dMeters < 2.0 || instSpeedKmh > 55.0) return;

            double dKm = dMeters / 1000.0;
            distanceKm += dKm;
            double gpsSpeed = loc.hasSpeed() && loc.getSpeed() > 0.3 ? loc.getSpeed() * 3.6 : instSpeedKmh;
            currentSpeedKmh = currentSpeedKmh > 0 ? (currentSpeedKmh * 0.55 + gpsSpeed * 0.45) : gpsSpeed;

            if (loc.hasAltitude() && lastValidLoc.hasAltitude()) {
                double dAlt = loc.getAltitude() - lastValidLoc.getAltitude();
                if (dAlt > 0.6 && dAlt < 18.0) elevGain += dAlt;
            }

            if (distanceKm >= nextSplitKm) {
                long nowElapsed = getElapsedMs();
                long splitMs = Math.max(1000L, nowElapsed - lastSplitElapsedMs);
                double elevDelta = (lastSplitAlt != null && loc.hasAltitude()) ? (loc.getAltitude() - lastSplitAlt) : 0;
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
                lastSplitAlt = loc.hasAltitude() ? loc.getAltitude() : null;
            }
        } else {
            lastSplitAlt = loc.hasAltitude() ? loc.getAltitude() : null;
        }

        lastValidLoc = loc;
        try {
            JSONObject pt = new JSONObject();
            pt.put("lat", loc.getLatitude());
            pt.put("lng", loc.getLongitude());
            pt.put("alt", loc.hasAltitude() ? loc.getAltitude() : 0);
            pt.put("acc", acc);
            pt.put("ts", System.currentTimeMillis());
            pointsArr.put(pt);
        } catch (Exception ignored) {}

        persistSnapshot(true);
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}
    @Override
    public void onProviderEnabled(String provider) {}
    @Override
    public void onProviderDisabled(String provider) {}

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

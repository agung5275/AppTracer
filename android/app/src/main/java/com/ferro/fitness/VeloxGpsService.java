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
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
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
import android.speech.tts.TextToSpeech;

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
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class VeloxGpsService extends Service implements LocationListener, SensorEventListener {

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
    private long movingMs = 0;
    private long lastTickerMs = 0;
    private final ArrayDeque<double[]> speedWindow = new ArrayDeque<>(); // [tsMs, distMeters]

    // Accelerometer / Step Sensor Fusion
    private SensorManager sensorManager;
    private Sensor stepSensor;
    private Sensor accelSensor;
    private Sensor pressureSensor;
    private boolean hasHardwareStep = false;
    private boolean hasBarometer = false;
    private Double baroSmoothedAlt = null;
    private Double baroAnchorAlt = null;
    private Double gpsAltAnchor = null;
    private double elevLoss = 0;

    // RunnerUp-style Voice Coach (TextToSpeech Audio Cues)
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean voiceCoachEnabled = true;
    private final ArrayDeque<Long> stepTimestamps = new ArrayDeque<>();
    private int stepsSinceLastGps = 0;
    private int liveCadenceSpm = 0;
    private long lastStepMs = 0;
    private double accelFiltered = 9.81;
    private boolean accelPeakArmed = false;
    private long lastAccelStepMs = 0;
    private final StringBuilder pointsJsonBuf = new StringBuilder(8192);
    private int pointsCount = 0;
    private final JSONArray splitsArr = new JSONArray();
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private int nextSplitKm = 1;
    private long lastSplitElapsedMs = 0;
    private Double lastSplitAlt = null;

    @Override
    public void onCreate() {
        super.onCreate();
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) {
            stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
            pressureSensor = sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE);
            hasHardwareStep = stepSensor != null;
            hasBarometer = pressureSensor != null;
        }
        try {
            tts = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS) {
                    int r = tts.setLanguage(new Locale("id", "ID"));
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        tts.setLanguage(Locale.getDefault());
                    }
                    tts.setSpeechRate(1.02f);
                    ttsReady = true;
                }
            });
        } catch (Exception ignored) {}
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
            if (intent.hasExtra("voiceCoach")) voiceCoachEnabled = intent.getBooleanExtra("voiceCoach", true);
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
        elevLoss = 0;
        smoothedAlt = null;
        baroSmoothedAlt = null;
        baroAnchorAlt = null;
        gpsAltAnchor = null;
        currentSpeedKmh = 0;
        kalmanVariance = -1;
        kalmanLastMs = 0;
        lastElapsedNanos = 0;
        lastFilteredLoc = null;
        lastMotionMs = startedAt;
        movingMs = 0;
        lastTickerMs = startedAt;
        speedWindow.clear();
        stepTimestamps.clear();
        stepsSinceLastGps = 0;
        liveCadenceSpm = 0;
        lastStepMs = 0;
        nextSplitKm = 1;
        lastSplitElapsedMs = 0;
        lastSplitAlt = null;
        synchronized (pointsJsonBuf) {
            pointsJsonBuf.setLength(0);
            pointsCount = 0;
        }
        while (splitsArr.length() > 0) splitsArr.remove(0);

        acquireWakeLock();
        int fgType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        ServiceCompat.startForeground(this, NOTIF_ID, buildNotification("00:00 · 0.00 km"), fgType);
        requestLocationUpdates();
        registerMotionSensors();
        startTicker();
        persistSnapshot(true);
        speakCue("Lari dimulai. Mode " + runType);
    }

    private void pauseSession() {
        if (!isRunning || isPaused) return;
        elapsedMsBeforePause = getElapsedMs();
        isPaused = true;
        currentSpeedKmh = 0;
        speedWindow.clear();
        removeLocationUpdates();
        unregisterMotionSensors();
        updateNotification();
        persistSnapshot(true);
        speakCue("Lari dijeda");
    }

    private void resumeSession() {
        if (!isRunning || !isPaused) return;
        isPaused = false;
        resumedAt = System.currentTimeMillis();
        lastTickerMs = resumedAt;
        kalmanVariance = -1; // Re-anchor cleanly without straight jump across pause
        lastFilteredLoc = null;
        speedWindow.clear();
        stepsSinceLastGps = 0;
        requestLocationUpdates();
        registerMotionSensors();
        updateNotification();
        persistSnapshot(true);
        speakCue("Lari dilanjutkan");
    }

    private void stopSession() {
        if (isRunning && !isPaused) {
            elapsedMsBeforePause = getElapsedMs();
        }
        isRunning = false;
        isPaused = false;
        removeLocationUpdates();
        unregisterMotionSensors();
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

    private void registerMotionSensors() {
        if (sensorManager == null) return;
        try {
            if (stepSensor != null) {
                sensorManager.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_GAME);
            }
            if (!hasHardwareStep && accelSensor != null) {
                sensorManager.registerListener(this, accelSensor, SensorManager.SENSOR_DELAY_GAME);
            }
            if (pressureSensor != null) {
                sensorManager.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL);
            }
        } catch (Exception ignored) {}
    }

    private void unregisterMotionSensors() {
        if (sensorManager != null) {
            try { sensorManager.unregisterListener(this); } catch (Exception ignored) {}
        }
    }

    private void speakCue(String text) {
        if (!voiceCoachEnabled || !ttsReady || tts == null || text == null || text.isEmpty()) return;
        try {
            tts.speak(text, TextToSpeech.QUEUE_ADD, null, "velox_" + System.currentTimeMillis());
        } catch (Exception ignored) {}
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!isRunning || isPaused || event == null) return;
        long now = System.currentTimeMillis();
        if (event.sensor.getType() == Sensor.TYPE_PRESSURE) {
            float baroAlt = SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, event.values[0]);
            if (baroSmoothedAlt == null) {
                baroSmoothedAlt = (double) baroAlt;
                baroAnchorAlt = baroSmoothedAlt;
            } else {
                baroSmoothedAlt = baroSmoothedAlt * 0.88 + baroAlt * 0.12;
                double d = baroSmoothedAlt - baroAnchorAlt;
                if (d >= 1.5 && d < 25.0) {
                    elevGain += d;
                    baroAnchorAlt = baroSmoothedAlt;
                } else if (d <= -1.5 && d > -25.0) {
                    elevLoss += Math.abs(d);
                    baroAnchorAlt = baroSmoothedAlt;
                }
            }
            smoothedAlt = baroSmoothedAlt;
        } else if (event.sensor.getType() == Sensor.TYPE_STEP_DETECTOR) {
            recordStep(now);
        } else if (event.sensor.getType() == Sensor.TYPE_ACCELEROMETER && !hasHardwareStep) {
            double mag = Math.sqrt(
                event.values[0] * event.values[0] +
                event.values[1] * event.values[1] +
                event.values[2] * event.values[2]
            );
            accelFiltered = accelFiltered * 0.8 + mag * 0.2;
            if (accelFiltered > 11.4 && !accelPeakArmed) {
                accelPeakArmed = true;
            } else if (accelFiltered < 10.1 && accelPeakArmed) {
                accelPeakArmed = false;
                if (now - lastAccelStepMs >= 240L) {
                    lastAccelStepMs = now;
                    recordStep(now);
                }
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    private void recordStep(long nowMs) {
        lastStepMs = nowMs;
        stepsSinceLastGps++;
        stepTimestamps.addLast(nowMs);
        while (!stepTimestamps.isEmpty() && nowMs - stepTimestamps.peekFirst() > 6000L) {
            stepTimestamps.removeFirst();
        }
        if (stepTimestamps.size() >= 2) {
            long spanMs = Math.max(1000L, stepTimestamps.peekLast() - stepTimestamps.peekFirst());
            liveCadenceSpm = (int) Math.min(220, Math.round(((stepTimestamps.size() - 1) * 60000.0) / spanMs));
        }
    }

    private double estimatedStrideMeters() {
        if ("Walk".equals(sport) || liveCadenceSpm < 130) return 0.72;
        if (liveCadenceSpm >= 175) return 1.18;
        if (liveCadenceSpm >= 158) return 0.98;
        return 0.84;
    }

    private void startTicker() {
        stopTicker();
        lastTickerMs = System.currentTimeMillis();
        tickerRunnable = new Runnable() {
            @Override
            public void run() {
                long now = System.currentTimeMillis();
                long dt = Math.max(0L, Math.min(2500L, now - lastTickerMs));
                lastTickerMs = now;
                if (isRunning && !isPaused) {
                    boolean gpsMoving = (now - lastMotionMs) <= 8500L;
                    boolean stepMoving = (now - lastStepMs) <= 4500L && liveCadenceSpm >= 75;
                    if (gpsMoving || stepMoving) {
                        movingMs += dt;
                    }
                    if (!gpsMoving && !stepMoving) {
                        currentSpeedKmh = 0;
                        liveCadenceSpm = 0;
                    }
                    if (now - lastStepMs > 4000L) {
                        liveCadenceSpm = 0;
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
        if (!isRunning) return movingMs;
        return movingMs;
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

        // Reject degraded cell/poor fixes once locked; bridge short drops using step sensor fusion
        long sinceLastMs = kalmanLastMs > 0 ? Math.max(0, nowMs - kalmanLastMs) : 0;
        if (pointsCount > 0 && acc > (sinceLastMs > 12000L ? 30f : 22f)) {
            if (stepsSinceLastGps >= 4 && liveCadenceSpm >= 90 && !"Ride".equals(sport)) {
                double stepDistKm = (stepsSinceLastGps * estimatedStrideMeters()) / 1000.0;
                distanceKm += stepDistKm;
                stepsSinceLastGps = 0;
                lastMotionMs = System.currentTimeMillis();
                double stepSpeedKmh = Math.min(maxSportSpeedKmh(), (liveCadenceSpm * estimatedStrideMeters() * 60.0) / 1000.0);
                currentSpeedKmh = currentSpeedKmh > 0 ? (currentSpeedKmh * 0.4 + stepSpeedKmh * 0.6) : stepSpeedKmh;
            }
            persistSnapshot(true);
            return;
        }
        if (pointsCount == 0 && acc > 35f) {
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
            stepsSinceLastGps = 0;
            double dKm = dMeters / 1000.0;
            distanceKm += dKm;

            // 8-second rolling path speed + Doppler + sprint cadence fusion (stable on 400m oval curves)
            long sysNow = System.currentTimeMillis();
            speedWindow.addLast(new double[]{ sysNow, dMeters });
            while (!speedWindow.isEmpty() && sysNow - speedWindow.peekFirst()[0] > 8000L) {
                speedWindow.removeFirst();
            }
            double winDist = 0;
            for (double[] item : speedWindow) winDist += item[1];
            double winSec = speedWindow.size() >= 2
                ? Math.max(1.8, (speedWindow.peekLast()[0] - speedWindow.peekFirst()[0]) / 1000.0)
                : dtSec;
            double pathSpeedKmh = (winDist / winSec) * 3.6;
            double dopplerKmh = dopplerMoving ? loc.getSpeed() * 3.6 : pathSpeedKmh;
            double cadenceBoostKmh = (liveCadenceSpm >= 172 && !"Ride".equals(sport))
                ? (liveCadenceSpm * estimatedStrideMeters() * 60.0) / 1000.0
                : pathSpeedKmh;
            double targetSpeed = (dopplerMoving && acc <= 15f)
                ? (dopplerKmh * 0.55 + pathSpeedKmh * 0.35 + cadenceBoostKmh * 0.10)
                : (pathSpeedKmh * 0.85 + cadenceBoostKmh * 0.15);
            double emaAlpha = (liveCadenceSpm >= 172 || Math.abs(targetSpeed - currentSpeedKmh) > 2.4) ? 0.58 : 0.34;
            currentSpeedKmh = currentSpeedKmh > 0 ? (currentSpeedKmh * (1.0 - emaAlpha) + targetSpeed * emaAlpha) : targetSpeed;

            // OpenTracks-style deadband elevation tracking (prefers barometer, falls back to 1.5m hysteresis GPS)
            if (loc.hasAltitude() && !hasBarometer) {
                double rawAlt = loc.getAltitude();
                if (smoothedAlt == null) {
                    smoothedAlt = rawAlt;
                    gpsAltAnchor = rawAlt;
                } else {
                    smoothedAlt = smoothedAlt * 0.82 + rawAlt * 0.18;
                    if (gpsAltAnchor == null) gpsAltAnchor = smoothedAlt;
                    double delta = smoothedAlt - gpsAltAnchor;
                    if (delta >= 1.5 && delta < 20.0) {
                        elevGain += delta;
                        gpsAltAnchor = smoothedAlt;
                    } else if (delta <= -1.5 && delta > -20.0) {
                        elevLoss += Math.abs(delta);
                        gpsAltAnchor = smoothedAlt;
                    }
                }
            }

            if (distanceKm >= nextSplitKm) {
                long nowElapsed = getElapsedMs();
                long splitMs = Math.max(1000L, nowElapsed - lastSplitElapsedMs);
                long splitSec = Math.round(splitMs / 1000.0);
                double elevDelta = (lastSplitAlt != null && smoothedAlt != null) ? (smoothedAlt - lastSplitAlt) : 0;
                try {
                    JSONObject sp = new JSONObject();
                    sp.put("km", nextSplitKm);
                    sp.put("timeSec", splitSec);
                    sp.put("paceSec", splitSec);
                    sp.put("elevDelta", Math.round(elevDelta));
                    splitsArr.put(sp);
                } catch (Exception ignored) {}
                long pMin = splitSec / 60;
                long pRem = splitSec % 60;
                speakCue("Kilometer " + nextSplitKm + " selesai. Pace " + pMin + " menit " + pRem + " detik per kilometer.");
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
        double altVal = smoothedAlt != null ? Math.round(smoothedAlt * 10.0) / 10.0 : 0.0;
        double spdVal = Math.round(currentSpeedKmh * 10.0) / 10.0;
        String ptJson = String.format(
            Locale.US,
            "{\"lat\":%.6f,\"lng\":%.6f,\"alt\":%.1f,\"acc\":%d,\"spd\":%.1f,\"ts\":%d}",
            kalmanLat, kalmanLng, altVal, Math.round(acc), spdVal, System.currentTimeMillis()
        );
        synchronized (pointsJsonBuf) {
            if (pointsCount > 0) pointsJsonBuf.append(',');
            pointsJsonBuf.append(ptJson);
            pointsCount++;
        }

        persistSnapshot(true);
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}
    @Override
    public void onProviderEnabled(@NonNull String provider) {}
    @Override
    public void onProviderDisabled(@NonNull String provider) {}

    private int computeCurrentSplitPaceSec() {
        double splitDistKm = distanceKm - (nextSplitKm - 1);
        long splitElapsedMs = Math.max(0L, getElapsedMs() - lastSplitElapsedMs);
        if (splitDistKm >= 0.03 && splitElapsedMs >= 1500L) {
            long pace = Math.round((splitElapsedMs / 1000.0) / splitDistKm);
            if (pace > 90 && pace < 2400) return (int) pace;
        }
        if (currentSpeedKmh > 0.6) return (int) Math.round(3600.0 / currentSpeedKmh);
        return 0;
    }

    private void persistSnapshot(final boolean active) {
        final String stateStr = !active ? "idle" : (isPaused ? "paused" : "running");
        final String sportCopy = sport;
        final String runTypeCopy = runType;
        final long startedAtCopy = startedAt;
        final long durSec = Math.round(getElapsedMs() / 1000.0);
        final double distCopy = Math.round(distanceKm * 1000.0) / 1000.0;
        final long elevCopy = Math.round(elevGain);
        final int accCopy = Math.round(lastAccuracy);
        final int satUsedCopy = satUsed;
        final int satTotalCopy = satTotal;
        final boolean multiBandCopy = multiBand;
        final int cadCopy = liveCadenceSpm;
        final double spdCopy = Math.round(currentSpeedKmh * 10.0) / 10.0;
        final int splitPaceCopy = computeCurrentSplitPaceSec();
        final String splitsJson = splitsArr.toString();
        final String pointsJson;
        synchronized (pointsJsonBuf) {
            pointsJson = "[" + pointsJsonBuf.toString() + "]";
        }

        ioExecutor.execute(() -> {
            try {
                StringBuilder sb = new StringBuilder(pointsJson.length() + splitsJson.length() + 320);
                sb.append("{\"active\":").append(active)
                  .append(",\"state\":").append(JSONObject.quote(stateStr))
                  .append(",\"sport\":").append(JSONObject.quote(sportCopy))
                  .append(",\"runType\":").append(JSONObject.quote(runTypeCopy))
                  .append(",\"startedAt\":").append(startedAtCopy)
                  .append(",\"durationSec\":").append(durSec)
                  .append(",\"distanceKm\":").append(String.format(Locale.US, "%.3f", distCopy))
                  .append(",\"elevGain\":").append(elevCopy)
                  .append(",\"accuracy\":").append(accCopy)
                  .append(",\"satUsed\":").append(satUsedCopy)
                  .append(",\"satTotal\":").append(satTotalCopy)
                  .append(",\"multiBand\":").append(multiBandCopy)
                  .append(",\"cadence\":").append(cadCopy)
                  .append(",\"speedKmh\":").append(String.format(Locale.US, "%.1f", spdCopy))
                  .append(",\"currentSplitPaceSec\":").append(splitPaceCopy)
                  .append(",\"splits\":").append(splitsJson)
                  .append(",\"points\":").append(pointsJson)
                  .append('}');

                SharedPreferences prefs = getSharedPreferences(PREFS_GPS, Context.MODE_PRIVATE);
                prefs.edit().putString("snapshot", sb.toString()).commit();
            } catch (Exception ignored) {}
        });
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
        unregisterMotionSensors();
        stopTicker();
        releaseWakeLock();
        ioExecutor.shutdown();
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

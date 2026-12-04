package com.ferro.fitness;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VeloxWidget")
public class VeloxWidgetPlugin extends Plugin {

    private static final String CHANNEL_ID = "velox_lockscreen_card";
    private static final int LOCK_NOTIF_ID = 7711;

    @PluginMethod
    public void updateWidget(PluginCall call) {
        Context ctx = getContext();
        int streak = call.getInt("streak", 0);
        String todayText = call.getString("todayText", "0.00 km · 0 set");
        int goalPct = call.getInt("goalPct", 0);
        String daysMask = call.getString("daysMask", "0000000");
        int todayIdx = call.getInt("todayIdx", 0);
        String weekKm = call.getString("weekKm", "0.00 KM");
        String lastRun = call.getString("lastRun", "Siap Lari GPS");
        boolean lockScreenCard = Boolean.TRUE.equals(call.getBoolean("lockScreenCard", false));

        SharedPreferences prefs = ctx.getSharedPreferences(VeloxWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putInt("streak", streak)
            .putString("todayText", todayText)
            .putInt("goalPct", goalPct)
            .putString("daysMask", daysMask)
            .putInt("todayIdx", todayIdx)
            .putString("weekKm", weekKm)
            .putString("lastRun", lastRun)
            .apply();

        VeloxWidgetProvider.refreshAllWidgets(ctx);
        updateLockScreenNotification(ctx, lockScreenCard, streak, todayText, goalPct);
        call.resolve();
    }

    private void updateLockScreenNotification(Context ctx, boolean enabled, int streak, String todayText, int goalPct) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (!enabled) {
            nm.cancel(LOCK_NOTIF_ID);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Velox Lock Screen Telemetry",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }

        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            ctx, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ferro)
            .setColor(0xFFFF5A1F)
            .setContentTitle("VELOX · " + streak + " Hari Streak (" + goalPct + "%)")
            .setContentText(todayText)
            .setProgress(100, Math.max(0, Math.min(100, goalPct)), false)
            .setOngoing(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(pi);

        try {
            nm.notify(LOCK_NOTIF_ID, b.build());
        } catch (SecurityException ignored) {}
    }
}

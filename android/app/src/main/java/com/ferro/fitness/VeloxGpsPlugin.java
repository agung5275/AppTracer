package com.ferro.fitness;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VeloxGps")
public class VeloxGpsPlugin extends Plugin {

    @PluginMethod
    public void startTracking(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_START);
        i.putExtra("sport", call.getString("sport", "Run"));
        i.putExtra("runType", call.getString("runType", "Easy Run"));
        i.putExtra("voiceCoach", Boolean.TRUE.equals(call.getBoolean("voiceCoach", true)));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(i);
        } else {
            ctx.startService(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void pauseTracking(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_PAUSE);
        ctx.startService(i);
        call.resolve();
    }

    @PluginMethod
    public void resumeTracking(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_RESUME);
        ctx.startService(i);
        call.resolve();
    }

    @PluginMethod
    public void stopTracking(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_STOP);
        ctx.startService(i);
        call.resolve();
    }

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(VeloxGpsService.PREFS_GPS, Context.MODE_PRIVATE);
        String raw = prefs.getString("snapshot", null);
        JSObject ret = new JSObject();
        ret.put("snapshot", raw);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearSnapshot(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(VeloxGpsService.PREFS_GPS, Context.MODE_PRIVATE);
        prefs.edit().remove("snapshot").apply();
        call.resolve();
    }

    @PluginMethod
    public void warmUpGps(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_WARMUP);
        try { ctx.startService(i); } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void stopWarmUp(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, VeloxGpsService.class);
        i.setAction(VeloxGpsService.ACTION_STOP_WARMUP);
        try { ctx.startService(i); } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void requestBatteryOptimizationExemption(PluginCall call) {
        Context ctx = getContext();
        boolean ignoring = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            ignoring = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
            if (!ignoring) {
                try {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    i.setData(Uri.parse("package:" + ctx.getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(i);
                } catch (Exception ignored) {}
            }
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }
}

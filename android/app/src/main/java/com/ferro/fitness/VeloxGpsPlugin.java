package com.ferro.fitness;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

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
}

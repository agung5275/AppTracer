package com.ferro.fitness;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class VeloxRunWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int id : appWidgetIds) updateAppWidget(context, appWidgetManager, id);
    }

    static void updateAppWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(VeloxWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
        String weekKm = prefs.getString("weekKm", "0.00 KM");
        String lastRun = prefs.getString("lastRun", "Siap Lari GPS");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.velox_widget_run);
        views.setTextViewText(R.id.wr_km, weekKm);
        views.setTextViewText(R.id.wr_last, lastRun);

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 3, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_run_root, pi);
        mgr.updateAppWidget(appWidgetId, views);
    }
}

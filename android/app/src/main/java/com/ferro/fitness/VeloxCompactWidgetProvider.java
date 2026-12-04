package com.ferro.fitness;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class VeloxCompactWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int id : appWidgetIds) updateAppWidget(context, appWidgetManager, id);
    }

    static void updateAppWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(VeloxWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
        int streakWeeks = prefs.getInt("streak", 0);
        String todayText = prefs.getString("todayText", "0.00 km · 0 set");
        int goalPct = prefs.getInt("goalPct", 0);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.velox_widget_compact);
        views.setTextViewText(R.id.wc_streak, streakWeeks + " MINGGU");
        views.setTextViewText(R.id.wc_pct, goalPct + "%");
        views.setTextViewText(R.id.wc_sub, todayText);
        views.setProgressBar(R.id.wc_progress, 100, Math.max(0, Math.min(100, goalPct)), false);

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 2, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_compact_root, pi);
        mgr.updateAppWidget(appWidgetId, views);
    }
}

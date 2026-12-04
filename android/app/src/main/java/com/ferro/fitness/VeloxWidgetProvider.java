package com.ferro.fitness;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class VeloxWidgetProvider extends AppWidgetProvider {

    public static final String PREFS_NAME = "velox_widget_prefs";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void refreshAllWidgets(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids1 = mgr.getAppWidgetIds(new ComponentName(context, VeloxWidgetProvider.class));
        if (ids1 != null) for (int id : ids1) updateAppWidget(context, mgr, id);

        int[] ids2 = mgr.getAppWidgetIds(new ComponentName(context, VeloxCompactWidgetProvider.class));
        if (ids2 != null) for (int id : ids2) VeloxCompactWidgetProvider.updateAppWidget(context, mgr, id);

        int[] ids3 = mgr.getAppWidgetIds(new ComponentName(context, VeloxRunWidgetProvider.class));
        if (ids3 != null) for (int id : ids3) VeloxRunWidgetProvider.updateAppWidget(context, mgr, id);
    }

    static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int streakWeeks = prefs.getInt("streak", 0);
        String todayText = prefs.getString("todayText", "0.00 km minggu ini");
        int goalPct = prefs.getInt("goalPct", 0);
        String daysMask = prefs.getString("daysMask", "0000000");
        int todayIdx = prefs.getInt("todayIdx", 0);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.velox_widget);
        views.setTextViewText(R.id.widget_streak_val, streakWeeks + " MINGGU");
        views.setTextViewText(R.id.widget_today_text, todayText);
        views.setTextViewText(R.id.widget_goal_pct, goalPct + "%");
        views.setProgressBar(R.id.widget_progress, 100, Math.max(0, Math.min(100, goalPct)), false);

        int[] dotIds = new int[]{
            R.id.wd_img_0, R.id.wd_img_1, R.id.wd_img_2, R.id.wd_img_3, R.id.wd_img_4, R.id.wd_img_5, R.id.wd_img_6
        };
        for (int i = 0; i < 7; i++) {
            boolean done = i < daysMask.length() && daysMask.charAt(i) == '1';
            if (done) {
                views.setImageViewResource(dotIds[i], R.drawable.widget_dot_done);
            } else if (i == todayIdx) {
                views.setImageViewResource(dotIds[i], R.drawable.widget_dot_today);
            } else {
                views.setImageViewResource(dotIds[i], R.drawable.widget_dot_empty);
            }
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}

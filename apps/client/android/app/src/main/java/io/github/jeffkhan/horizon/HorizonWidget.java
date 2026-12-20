package io.github.jeffkhan.horizon;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.text.DateFormat;
import java.util.Date;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Home-screen widget: the next deadline with a live countdown, the two after it,
 * and today's study time. Data comes from the app (WidgetBridgePlugin); the
 * countdown itself runs in the launcher, so it ticks with the app closed.
 */
public class HorizonWidget extends AppWidgetProvider {
    private static final long DAY = 86_400_000L;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        render(ctx, mgr, ids);
    }

    static int count(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        return mgr.getAppWidgetIds(new ComponentName(ctx, HorizonWidget.class)).length;
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, HorizonWidget.class));
        if (ids.length > 0) render(ctx, mgr, ids);
    }

    private static String left(long ms) {
        long d = ms / DAY, h = (ms % DAY) / 3_600_000L, m = (ms % 3_600_000L) / 60_000L;
        if (d > 0) return d + (d == 1 ? " Day : " : " Days : ") + String.format("%02d", h) + " Hours";
        return String.format("%02d Hours : %02d Minutes", h, m);
    }

    private static String hm(long ms) {
        long m = Math.round(ms / 60_000.0);
        return m < 60 ? m + "m" : (m / 60) + "h " + String.format("%02d", m % 60) + "m";
    }

    static void render(Context ctx, AppWidgetManager mgr, int[] ids) {
        long now = System.currentTimeMillis();
        long nextRefresh = now + 30 * 60_000L;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.horizon_widget);
        Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.hz_root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        DateFormat fmt = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT);
        try {
            String raw = ctx.getSharedPreferences(WidgetBridgePlugin.PREFS, Context.MODE_PRIVATE).getString("data", null);
            JSONObject data = raw == null ? new JSONObject() : new JSONObject(raw);
            JSONArray items = data.optJSONArray("items");
            // Skip deadlines that have passed since the app last sent data.
            JSONArray upcoming = new JSONArray();
            if (items != null) for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                if (it.optLong("deadlineAt") > now) upcoming.put(it);
            }
            if (upcoming.length() == 0) {
                v.setTextViewText(R.id.hz_title, raw == null ? "Open Horizon once to fill this widget" : "No upcoming deadlines");
                v.setViewVisibility(R.id.hz_count, View.GONE);
                v.setViewVisibility(R.id.hz_days, View.GONE);
                v.setTextViewText(R.id.hz_due, "");
            } else {
                JSONObject first = upcoming.getJSONObject(0);
                long dl = first.getLong("deadlineAt");
                long rem = dl - now;
                v.setTextViewText(R.id.hz_title, first.optString("title", "Deadline"));
                v.setTextViewText(R.id.hz_due, "Due " + fmt.format(new Date(dl)));
                if (rem < DAY) {
                    // Under a day: a live HH:MM:SS countdown drawn by the launcher.
                    v.setViewVisibility(R.id.hz_days, View.GONE);
                    v.setViewVisibility(R.id.hz_count, View.VISIBLE);
                    v.setChronometer(R.id.hz_count, SystemClock.elapsedRealtime() + rem, null, true);
                    v.setChronometerCountDown(R.id.hz_count, true);
                    nextRefresh = Math.min(nextRefresh, dl + 1000);
                } else {
                    v.setViewVisibility(R.id.hz_count, View.GONE);
                    v.setViewVisibility(R.id.hz_days, View.VISIBLE);
                    v.setTextViewText(R.id.hz_days, left(rem));
                    // Switch to the live countdown once it's under a day.
                    nextRefresh = Math.min(nextRefresh, dl - DAY + 1000);
                }
                StringBuilder more = new StringBuilder();
                for (int i = 1; i < Math.min(3, upcoming.length()); i++) {
                    JSONObject it = upcoming.getJSONObject(i);
                    if (more.length() > 0) more.append('\n');
                    more.append(it.optString("title")).append(" · ").append(left(it.getLong("deadlineAt") - now));
                }
                v.setTextViewText(R.id.hz_more, more.toString());
                v.setViewVisibility(R.id.hz_more, more.length() > 0 ? View.VISIBLE : View.GONE);
            }
            JSONObject study = data.optJSONObject("study");
            if (study != null && study.optBoolean("enabled")) {
                long banked = study.optLong("todayMs");
                long since = study.optLong("studyingSince", 0);
                String label = "Study today " + hm(banked) + " of " + hm(study.optLong("goalMs"));
                if (since > 0) {
                    v.setViewVisibility(R.id.hz_study_live, View.VISIBLE);
                    v.setChronometer(R.id.hz_study_live, SystemClock.elapsedRealtime() - (now - since) - banked, null, true);
                    v.setChronometerCountDown(R.id.hz_study_live, false);
                    label = "Studying " + study.optString("subject", "") + " · today";
                } else v.setViewVisibility(R.id.hz_study_live, View.GONE);
                v.setTextViewText(R.id.hz_study, label);
                v.setViewVisibility(R.id.hz_study, View.VISIBLE);
            } else {
                v.setViewVisibility(R.id.hz_study, View.GONE);
                v.setViewVisibility(R.id.hz_study_live, View.GONE);
            }
        } catch (Exception e) {
            v.setTextViewText(R.id.hz_title, "Open Horizon to refresh");
        }
        mgr.updateAppWidget(ids, v);
        scheduleRefresh(ctx, nextRefresh);
    }

    private static void scheduleRefresh(Context ctx, long at) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(ctx, HorizonWidget.class).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, HorizonWidget.class)));
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 7, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        // Inexact is fine: the live countdown is drawn by the launcher; this only switches layouts.
        am.set(AlarmManager.RTC, at, pi);
    }
}

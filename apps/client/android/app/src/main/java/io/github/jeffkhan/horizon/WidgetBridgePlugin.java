package io.github.jeffkhan.horizon;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Receives what the home-screen widget should show from the web app. */
@CapacitorPlugin(name = "HorizonWidget")
public class WidgetBridgePlugin extends Plugin {
    static final String PREFS = "hz_widget";

    @PluginMethod
    public void update(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.length() > 20000) {
            call.reject("Missing or too large");
            return;
        }
        Context ctx = getContext();
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        e.putString("data", json);
        e.apply();
        HorizonWidget.refreshAll(ctx);
        JSObject ret = new JSObject();
        ret.put("widgets", HorizonWidget.count(ctx));
        call.resolve(ret);
    }
}

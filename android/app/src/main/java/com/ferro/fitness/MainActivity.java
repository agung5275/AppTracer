package com.ferro.fitness;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int lastTopDp = 0;
    private int lastBottomDp = 0;
    private int lastImeDp = 0;
    private int appliedTopDp = -1;
    private int appliedBottomDp = -1;
    private int appliedImeDp = -1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VeloxWidgetPlugin.class);
        registerPlugin(VeloxGpsPlugin.class);
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new InsetsBridge(), "VeloxInsets");
        }

        View decorView = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            float density = getResources().getDisplayMetrics().density;
            lastTopDp = Math.round(sysBars.top / density);
            lastBottomDp = Math.round(sysBars.bottom / density);
            lastImeDp = Math.max(0, Math.round((ime.bottom - sysBars.bottom) / density));
            applySafeAreaVars(lastTopDp, lastBottomDp, lastImeDp);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(decorView);
    }

    @Override
    public void onResume() {
        super.onResume();
        appliedTopDp = -1;
        applySafeAreaVars(lastTopDp, lastBottomDp, lastImeDp);
    }

    private void applySafeAreaVars(int topDp, int bottomDp, int imeDp) {
        if (topDp == appliedTopDp && bottomDp == appliedBottomDp && imeDp == appliedImeDp) return;
        if (getBridge() == null || getBridge().getWebView() == null) return;
        appliedTopDp = topDp;
        appliedBottomDp = bottomDp;
        appliedImeDp = imeDp;
        WebView webView = getBridge().getWebView();
        String js = "document.documentElement.style.setProperty('--android-sat','" + topDp + "px');" +
                    "document.documentElement.style.setProperty('--android-sab','" + bottomDp + "px');" +
                    "document.documentElement.style.setProperty('--android-ime','" + imeDp + "px');" +
                    "if(document.body)document.body.classList.toggle('keyboard-open'," + (imeDp > 0 ? "true" : "false") + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private class InsetsBridge {
        @JavascriptInterface
        public int getTopDp() { return lastTopDp; }

        @JavascriptInterface
        public int getBottomDp() { return lastBottomDp; }

        @JavascriptInterface
        public int getImeDp() { return lastImeDp; }

        @JavascriptInterface
        public void setLightBars(final boolean light) {
            runOnUiThread(() -> {
                WindowInsetsControllerCompat ctrl =
                    WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                if (ctrl != null) {
                    ctrl.setAppearanceLightStatusBars(light);
                    ctrl.setAppearanceLightNavigationBars(light);
                }
            });
        }
    }
}

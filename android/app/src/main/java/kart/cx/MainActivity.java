package kart.cx;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.airbnb.lottie.LottieAnimationView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String DEFAULT_CHANNEL_ID = "kart_default_channel";
    private static final String MESSAGES_CHANNEL_ID = "kart_messages";
    private static final String UPDATES_CHANNEL_ID = "kart_updates";
    private FrameLayout splashLayout;
    private LottieAnimationView lottieView;
    private boolean isSplashActive = false;
    private static final int SPLASH_COLOR = Color.parseColor("#FF0000");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Install Android 12+ SplashScreen and dismiss system splash immediately
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setKeepOnScreenCondition(() -> false);

        super.onCreate(savedInstanceState);

        createDefaultNotificationChannel();

        if (savedInstanceState == null) {
            isSplashActive = true;
            setSplashFullscreen();
            setupSplashAnimation();
        } else {
            isSplashActive = false;
            applyMainAppSystemBars();
        }
    }

    private void createDefaultNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) {
                return;
            }
            if (manager.getNotificationChannel(DEFAULT_CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    DEFAULT_CHANNEL_ID,
                    "KART Notifications",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Order updates, messages, and marketplace alerts from KART");
                channel.enableLights(true);
                channel.setLightColor(Color.parseColor("#1DADDD"));
                channel.enableVibration(true);
                manager.createNotificationChannel(channel);
            }
            if (manager.getNotificationChannel(MESSAGES_CHANNEL_ID) == null) {
                NotificationChannel messagesChannel = new NotificationChannel(
                    MESSAGES_CHANNEL_ID,
                    "KART Messages",
                    NotificationManager.IMPORTANCE_HIGH
                );
                messagesChannel.setDescription("Direct buyer and seller chat messages");
                messagesChannel.enableLights(true);
                messagesChannel.setLightColor(Color.parseColor("#1DADDD"));
                messagesChannel.enableVibration(true);
                manager.createNotificationChannel(messagesChannel);
            }
            if (manager.getNotificationChannel(UPDATES_CHANNEL_ID) == null) {
                NotificationChannel updatesChannel = new NotificationChannel(
                    UPDATES_CHANNEL_ID,
                    "KART Updates",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                updatesChannel.setDescription("Order status, wallet, and marketplace updates");
                manager.createNotificationChannel(updatesChannel);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void setSplashFullscreen() {
        Window window = getWindow();
        View decorView = window.getDecorView();

        // Force hardware layout beyond all screen limits (status bar, navigation bar, cutouts)
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        window.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(SPLASH_COLOR);
            window.setNavigationBarColor(SPLASH_COLOR);
        }

        WindowCompat.setDecorFitsSystemWindows(window, false);

        WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, decorView);
        insetsController.hide(WindowInsetsCompat.Type.systemBars());
        insetsController.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setPadding(0, 0, 0, 0);
        }
    }

    private void setupSplashAnimation() {
        splashLayout = new FrameLayout(this);
        splashLayout.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        splashLayout.setBackgroundColor(SPLASH_COLOR);

        lottieView = new LottieAnimationView(this);
        FrameLayout.LayoutParams lottieParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        );
        lottieView.setLayoutParams(lottieParams);
        lottieView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        lottieView.setAnimation(R.raw.splash);
        lottieView.setRepeatCount(0);

        lottieView.addAnimatorListener(new AnimatorListenerAdapter() {
            @Override
            public void onAnimationEnd(Animator animation) {
                dismissSplash();
            }
        });

        // Allow tapping anywhere to skip splash animation
        splashLayout.setOnClickListener(v -> dismissSplash());

        splashLayout.addView(lottieView);
        addContentView(splashLayout, splashLayout.getLayoutParams());

        lottieView.playAnimation();
    }

    private void dismissSplash() {
        if (!isSplashActive && splashLayout == null) {
            return;
        }
        isSplashActive = false;

        if (splashLayout != null) {
            splashLayout.animate()
                .alpha(0f)
                .setDuration(350)
                .withEndAction(() -> {
                    if (splashLayout != null && splashLayout.getParent() != null) {
                        ((ViewGroup) splashLayout.getParent()).removeView(splashLayout);
                        splashLayout = null;
                        if (lottieView != null) {
                            lottieView.cancelAnimation();
                            lottieView = null;
                        }
                    }
                    // Clear fullscreen flags and restore main app standard system bars
                    restoreNormalWindowMode();
                    applyMainAppSystemBars();
                })
                .start();
        } else {
            restoreNormalWindowMode();
            applyMainAppSystemBars();
        }
    }

    private void restoreNormalWindowMode() {
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        window.clearFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            window.setAttributes(lp);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (isSplashActive) {
            setSplashFullscreen();
        } else {
            applyMainAppSystemBars();
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (isSplashActive) {
            setSplashFullscreen();
        } else {
            applyMainAppSystemBars();
        }
    }

    @SuppressWarnings("deprecation")
    private void applyMainAppSystemBars() {
        Window window = getWindow();
        View decorView = window.getDecorView();

        WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, decorView);
        // Show status bar and navigation bar in main app (not fullscreen)
        insetsController.show(WindowInsetsCompat.Type.systemBars());

        boolean isDarkMode = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int barColor = isDarkMode ? Color.parseColor("#121316") : Color.WHITE;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(barColor);
            window.setNavigationBarColor(barColor);
        }
        insetsController.setAppearanceLightStatusBars(!isDarkMode);
        insetsController.setAppearanceLightNavigationBars(!isDarkMode);

        WindowCompat.setDecorFitsSystemWindows(window, false);

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, insets) -> {
                Insets systemInsets = insets.getInsets(WindowInsetsCompat.Type.systemBars());
                Insets imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomPadding = Math.max(systemInsets.bottom, imeInsets.bottom);
                v.setPadding(systemInsets.left, systemInsets.top, systemInsets.right, bottomPadding);
                v.setBackgroundColor(barColor);
                return insets;
            });
            contentView.requestApplyInsets();
        }
    }
}
import android.content.Context;
import android.media.*;
import android.os.Looper;
import java.io.*;
import java.lang.reflect.*;

/**
 * 폰에서 shell 권한으로 도는 통화 소리 다리(app_process).
 * stdin  : PCM16 mono 24kHz -> 통화 송신(상대가 듣는 소리)
 * stdout : 통화 수신(상대 목소리) -> PCM16 mono 24kHz
 * stderr : 상태 한 줄씩. 소리는 어디에도 저장하지 않는다.
 */
public class CallBridge {
    static final int RATE = 24000;

    static void log(String s) { System.err.println("BRIDGE " + s); System.err.flush(); }

    /** app_process에는 앱 정보가 없어 권한 검사가 패키지를 못 찾는다. shell로 채운다. */
    static Context context() throws Exception {
        Looper.prepareMainLooper();
        Class<?> at = Class.forName("android.app.ActivityThread");
        Constructor<?> c = at.getDeclaredConstructor();
        c.setAccessible(true);
        Object thread = c.newInstance();
        set(at, null, "sCurrentActivityThread", thread);
        set(at, thread, "mSystemThread", true);
        Class<?> bindClass = Class.forName("android.app.ActivityThread$AppBindData");
        Constructor<?> bc = bindClass.getDeclaredConstructor();
        bc.setAccessible(true);
        Object bind = bc.newInstance();
        android.content.pm.ApplicationInfo info = new android.content.pm.ApplicationInfo();
        info.packageName = "com.android.shell";
        set(bindClass, bind, "appInfo", info);
        set(at, thread, "mBoundApplication", bind);
        try { // Android 12+: getSystemContext가 ConfigurationController를 찾는다
            Class<?> cc = Class.forName("android.app.ConfigurationController");
            Constructor<?> ccc = cc.getDeclaredConstructor(Class.forName("android.app.ActivityThreadInternal"));
            ccc.setAccessible(true);
            set(at, thread, "mConfigurationController", ccc.newInstance(thread));
        } catch (ClassNotFoundException | NoSuchFieldException e) {
            log("no ConfigurationController");
        }
        Method m = at.getDeclaredMethod("getSystemContext");
        m.setAccessible(true);
        Context sys = (Context) m.invoke(thread);
        return sys.createPackageContext("com.android.shell", 0);
    }

    static void set(Class<?> cls, Object target, String field, Object value) throws Exception {
        Field f = cls.getDeclaredField(field);
        f.setAccessible(true);
        f.set(target, value);
    }

    public static void main(String[] args) {
        try {
            run(args);
        } catch (Throwable t) {
            Throwable c = t;
            while (c.getCause() != null) c = c.getCause();
            log("error " + c);
            System.exit(1);
        }
        System.exit(0);
    }

    static void run(String[] args) throws Exception {
        Context ctx = context();
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        log("interceptable=" + am.isPstnCallAudioInterceptable() + " mode=" + am.getMode());
        if (args.length > 0 && args[0].equals("probe")) return;

        long until = System.currentTimeMillis() + 30000;
        while (am.getMode() != AudioManager.MODE_IN_CALL) {
            if (System.currentTimeMillis() > until) throw new IllegalStateException("no call");
            Thread.sleep(100);
        }
        AudioFormat in = new AudioFormat.Builder().setSampleRate(RATE)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build();
        AudioFormat out = new AudioFormat.Builder().setSampleRate(RATE)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build();
        final AudioRecord rec = am.getCallDownlinkExtractionAudioRecord(in);
        final AudioTrack track = am.getCallUplinkInjectionAudioTrack(out);
        rec.startRecording();
        track.play();
        log("audio ready rec=" + rec.getRecordingState() + " track=" + track.getPlayState());

        Thread up = new Thread(() -> {
            byte[] buf = new byte[960]; // 20ms
            try {
                int n;
                while ((n = System.in.read(buf)) > 0) {
                    int w = track.write(buf, 0, n);
                    if (w < 0) { log("write error " + w); break; }
                }
            } catch (IOException e) {
                log("stdin " + e.getMessage());
            }
            log("underrun=" + track.getUnderrunCount()); // 송신음이 끊긴 횟수
            System.exit(0); // 컴퓨터 쪽이 끊기면 같이 끝난다
        });
        up.setDaemon(true);
        up.start();

        byte[] buf = new byte[960];
        OutputStream os = new FileOutputStream(FileDescriptor.out);
        while (am.getMode() == AudioManager.MODE_IN_CALL) {
            int n = rec.read(buf, 0, buf.length);
            if (n < 0) throw new IllegalStateException("read " + n);
            os.write(buf, 0, n);
        }
        log("call ended");
        rec.release();
        track.release();
    }
}

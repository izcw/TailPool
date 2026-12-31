import { registerRootComponent } from "expo";
import Constants from "expo-constants";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { phoneAgent, phoneEvent } from "../web/src/media/bridge";
import { isDownload, makeSession, privateOrigin } from "./session";
import { choose } from "./picker";

// A locally served Expo project opens its own host. A development build can
// also be pointed at an explicit Tailscale address, never a public origin.
function Phone() {
  const dark = useColorScheme() === "dark";
  const [server, connect] = useState(() =>
    privateOrigin("http://" + Constants.expoConfig?.hostUri),
  );
  const [address, setAddress] = useState(server || "");
  const [error, fail] = useState("");
  const web = useRef<WebView<object>>(null);
  const current = useRef(server);
  const backgroundColor = dark ? "#151519" : "#f5f5f7";
  const color = dark ? "#f6f6f8" : "#1b1b20";
  const session = useMemo(
    () =>
      makeSession(choose, (origin, data) => {
        if (current.current !== origin) return;
        const payload = JSON.stringify(data)
          .replace(/\u2028/g, "\\u2028")
          .replace(/\u2029/g, "\\u2029");
        web.current?.injectJavaScript(
          `if(location.origin===${JSON.stringify(origin)})window.dispatchEvent(new CustomEvent('${phoneEvent}',{detail:${payload}}));true;`,
        );
      }),
    [],
  );
  useEffect(() => () => session.stop(), [session]);
  function enter() {
    const value = address
      .trim()
      .replace(/^http:\/\//, "")
      .split("/")[0];
    const origin = privateOrigin(
      "http://" + value + (value.includes(":") ? "" : ":8787"),
    );
    if (!origin) return fail("请输入电脑的 Tailscale IPv4 地址和端口。");
    fail("");
    current.current = origin;
    connect(origin);
  }
  function lost() {
    session.stop();
    current.current = undefined;
    connect(undefined);
    fail("无法连接这台电脑，请检查 Tailscale 和共享开关。");
  }
  return (
    <SafeAreaView style={[styles.full, { backgroundColor }]}>
      {server ? (
        <WebView<object>
          ref={web}
          source={{ uri: server + "/" }}
          style={[styles.full, { backgroundColor }]}
          applicationNameForUserAgent={phoneAgent}
          allowsInlineMediaPlayback
          allowsBackForwardNavigationGestures
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(request) => {
            if (isDownload(current.current, request.url)) return true;
            if (request.isTopFrame === false)
              return (
                request.url === "about:blank" || request.url.startsWith("blob:")
              );
            const origin = privateOrigin(request.url);
            if (!origin) return false;
            if (current.current !== origin) session.stop();
            current.current = origin;
            return true;
          }}
          onMessage={({ nativeEvent }) => {
            if (
              current.current &&
              privateOrigin(nativeEvent.url) === current.current
            )
              void session.receive(nativeEvent.url, nativeEvent.data);
          }}
          onFileDownload={({ nativeEvent }) => {
            const link = nativeEvent.downloadUrl;
            if (isDownload(current.current, link))
              void Linking.openURL(link).catch(() => {});
          }}
          onContentProcessDidTerminate={() => {
            session.stop();
            web.current?.reload();
          }}
          onError={lost}
        />
      ) : (
        <View style={styles.connect}>
          <Text style={[styles.title, { color }]}>PrivateFiles</Text>
          <TextInput
            style={[styles.field, { color }]}
            value={address}
            placeholder="100.x.x.x:8787"
            autoCorrect={false}
            autoCapitalize="none"
            keyboardType="url"
            onChangeText={setAddress}
            onSubmitEditing={enter}
            returnKeyType="go"
          />
          {error && <Text style={styles.error}>{error}</Text>}
          <Pressable
            accessibilityRole="button"
            style={styles.button}
            onPress={enter}
          >
            <Text style={styles.label}>连接设备</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  full: { flex: 1 },
  connect: {
    flex: 1,
    paddingHorizontal: 28,
    gap: 18,
    justifyContent: "center",
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  title: { fontSize: 26, fontWeight: "600" },
  field: {
    padding: 16,
    borderRadius: 20,
    backgroundColor: "#85858e20",
    fontSize: 16,
  },
  error: { fontSize: 13, color: "#df4642" },
  button: {
    backgroundColor: "#007aff",
    borderRadius: 22,
    padding: 14,
    alignItems: "center",
  },
  label: { color: "white", fontSize: 16, fontWeight: "500" },
});
function App() {
  return (
    <SafeAreaProvider>
      <Phone />
    </SafeAreaProvider>
  );
}
registerRootComponent(App);

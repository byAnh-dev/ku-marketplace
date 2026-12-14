/*
 * AuthScreen.tsx | KU Marketplace | EECS 581
 * Purpose: Handle sign-in, registration and verification retries.
 * Inputs: KU credentials, registration fields and session callbacks.
 * Outputs: Session, field feedback or verification guidance.
 * First tracked: 2026-11-08 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native, Expo and the authentication client.
 */

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { useFonts, PlusJakartaSans_400Regular, PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans';
import { AccountRequestError, login, register, resendVerification, Session } from './auth';

// Registration limits apply to UTF-8 bytes. A single visible character can use several bytes.
function passwordBytes(password: string): number {
  let bytes = 0;
  for (const character of password) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

export function AuthScreen({ onLogin, onBack }: { onLogin: (session: Session) => void; onBack: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});
  const [clock, setClock] = useState(Date.now);
  const inFlight = useRef(false);
  const { height } = useWindowDimensions();
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular, PlusJakartaSans_600SemiBold,
    'Poppins-Regular': require('../assets/login/Poppins-Regular.ttf'),
    'Inter-Regular': require('../assets/login/Inter-Regular.ttf'),
    'Inter-Medium': require('../assets/login/Inter-Medium.ttf'),
  });
  const jakarta = fontsLoaded ? styles.jakarta : undefined;
  const semibold = fontsLoaded ? styles.jakartaSemibold : styles.semibold;
  const poppins = fontsLoaded ? styles.poppins : undefined;
  const inter = fontsLoaded ? styles.inter : undefined;
  const interMedium = fontsLoaded ? styles.interMedium : undefined;
  const isLogin = mode === 'login';
  const normalizedEmail = email.trim().toLowerCase();
  const retryAt = cooldowns[normalizedEmail] ?? 0;
  const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));

  // Schedule a refresh at the retry deadline instead of polling the server during the cooldown.
  useEffect(() => {
    const delay = retryAt - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.min(1000, delay));
    return () => clearTimeout(timer);
  }, [retryAt, clock]);

  function startCooldown(seconds: number) {
    setCooldowns(previous => ({ ...previous, [normalizedEmail]: Date.now() + seconds * 1000 }));
  }

  async function resend() {
    if (inFlight.current || retryAt > Date.now()) return;
    setError(''); setNotice('');
    if (!/^[^@\s]+@ku\.edu$/i.test(email.trim())) { setError('Use your @ku.edu email address.'); return; }
    inFlight.current = true; setBusy(true);
    try {
      const result = await resendVerification(normalizedEmail);
      setNotice(result.message);
      startCooldown(result.retryAfterSeconds);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not resend the verification email.'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function switchMode() {
    setMode(isLogin ? 'register' : 'login');
    setPassword(''); setConfirmation(''); setPasswordVisible(false);
    setError(''); setNotice(''); setHelpOpen(false);
  }

  async function submit() {
    // The ref blocks a second tap before React has rendered the busy state.
    if (inFlight.current) return;
    setError(''); setNotice('');
    if (!/^[^@\s]+@ku\.edu$/i.test(email.trim())) { setError('Use your @ku.edu email address.'); return; }
    if (mode === 'register') {
      if (displayName.trim().length < 2) { setError('Enter a display name.'); return; }
      const bytes = passwordBytes(password);
      if (bytes < 12 || bytes > 72) {
        setError('Use a password between 12 and 72 bytes.'); return;
      }
      if (password !== confirmation) { setError('Passwords do not match.'); return; }
    }
    inFlight.current = true; setBusy(true);
    try {
      if (mode === 'register') {
        const result = await register(displayName.trim(), email.trim(), password, confirmation);
        setNotice(result);
        startCooldown(60);
        setMode('login'); setPassword(''); setConfirmation(''); setPasswordVisible(false); setHelpOpen(true);
      } else {
        onLogin(await login(email.trim(), password));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate.');
      if (isLogin && err instanceof AccountRequestError && err.status === 403) setHelpOpen(true);
    }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <View style={styles.screen}>
    <Image source={require('../assets/login/backdrop.png')} style={styles.backdrop} contentFit="fill" accessible={false} />
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.page, { paddingTop: isLogin ? Math.min(240, height * 240 / 874) : 90 }]}>
        <View style={styles.form}>
          <Text accessibilityRole="header" style={styles.heading}>{isLogin ? 'Welcome back!' : 'Create KU account'}</Text>
          <Text style={[styles.subtitle, jakarta]}>{isLogin ? 'Sign in with your KU email to continue' :
            'After registering, open the link in your KU email within 30 minutes. Then return here to log in.'}</Text>
          {!isLogin && <View style={styles.field}>
            <Text style={[styles.label, poppins]}>Display name</Text>
            <TextInput editable={!busy} style={[styles.input, inter]} placeholder="Display name" placeholderTextColor="#6c7278" accessibilityLabel="Display name"
              autoCapitalize="words" value={displayName} onChangeText={setDisplayName} />
          </View>}
          <View style={styles.field}>
            <Text style={[styles.label, poppins]}>Email</Text>
            <TextInput editable={!busy} style={[styles.input, inter]} placeholder="ku@edu" placeholderTextColor="#6c7278" accessibilityLabel="KU email"
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" value={email}
              onChangeText={value => { setEmail(value); setError(''); setNotice(''); }} />
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, poppins]}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput editable={!busy} style={[styles.passwordInput, interMedium]} placeholder="*******" placeholderTextColor="#6c7278" accessibilityLabel="Password"
                secureTextEntry={!passwordVisible} autoCorrect={false} autoCapitalize="none" autoComplete={isLogin ? 'current-password' : 'new-password'}
                returnKeyType={isLogin ? 'go' : 'default'} onSubmitEditing={isLogin ? submit : undefined} value={password} onChangeText={setPassword} />
              <Pressable accessibilityRole="button" accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                disabled={busy} style={styles.eyeButton} onPress={() => setPasswordVisible(value => !value)}>
                {passwordVisible ? <Text style={[styles.helpLink, poppins]}>Hide</Text> :
                  <Image source={require('../assets/login/eye-off.svg')} style={styles.eye} accessible={false} />}
              </Pressable>
            </View>
          </View>
          {!isLogin && <View style={styles.field}>
            <Text style={[styles.label, poppins]}>Confirm password</Text>
            <TextInput editable={!busy} style={[styles.input, inter]} placeholder="Confirm password" placeholderTextColor="#6c7278" accessibilityLabel="Confirm password"
              secureTextEntry autoCorrect={false} autoCapitalize="none" autoComplete="new-password" value={confirmation} onChangeText={setConfirmation} />
          </View>}
          {isLogin && <Pressable accessibilityRole="button" accessibilityState={{ expanded: helpOpen }} disabled={busy}
            hitSlop={{ top: 8, bottom: 0, left: 6, right: 4 }} style={styles.forgot} onPress={() => setHelpOpen(open => !open)}>
            <Text style={[styles.helpLink, poppins]}>Forgot Password ?</Text>
          </Pressable>}
          {isLogin && helpOpen && <View style={styles.helpPanel}>
            <Text style={[styles.helpBody, jakarta]}>Password reset is unavailable. If you still need to verify your KU email, you can request another verification link.</Text>
            <Pressable accessibilityRole="button" disabled={busy || remaining > 0} onPress={resend}>
              <Text style={[styles.helpLink, poppins, (busy || remaining > 0) && styles.muted]}>Resend verification email</Text>
            </Pressable>
            {remaining > 0 && <Text style={[styles.helpBody, jakarta]}>You can request another link in {remaining} seconds.</Text>}
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setHelpOpen(false)}>
              <Text style={[styles.helpLink, poppins]}>Close</Text>
            </Pressable>
          </View>}
          {!!error && <Text accessibilityRole="alert" style={[styles.error, jakarta]}>{error}</Text>}
          {!!notice && <Text accessibilityLiveRegion="polite" style={[styles.notice, jakarta]}>{notice}</Text>}
          {busy ? <View style={styles.busy}><ActivityIndicator accessibilityLabel="Submitting account request" /></View> :
            <Pressable accessibilityRole="button" onPress={submit} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Image source={require('../assets/login/button-fill.png')} contentFit="fill" style={styles.backdrop} accessible={false} />
              <Text style={[styles.actionText, interMedium]}>{isLogin ? 'Log In' : 'Register'}</Text>
            </Pressable>}
          <View style={styles.prompt}>
            {isLogin && <Text style={[styles.promptText, jakarta]}>Don't have an account?</Text>}
            <Pressable accessibilityRole="button" disabled={busy} hitSlop={10} onPress={switchMode}>
              <Text style={[styles.switchLink, semibold]}>{isLogin ? 'Sign up' : 'Already registered? Log in'}</Text>
            </Pressable>
          </View>
          <View style={styles.verified}>
            <Image source={require('../assets/login/verified.svg')} style={styles.shield} accessible={false} />
            <Text style={[styles.footnote, jakarta]}>Verified Jayhawk student network</Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
    <SafeAreaView pointerEvents="box-none" style={styles.backArea}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to marketplace" disabled={busy} style={styles.back} onPress={onBack}>
        <View style={styles.chevron} />
      </Pressable>
    </SafeAreaView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'white' },
  flex: { flex: 1 },
  backdrop: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  page: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 26, paddingBottom: 36 },
  form: { width: '100%', maxWidth: 420, transform: [{ translateX: 1 }] },
  heading: { color: '#20252d', fontSize: 30, fontWeight: '700', lineHeight: 38, letterSpacing: 2, textAlign: 'center',
    transform: Platform.OS === 'web' ? [{ translateY: -3 }, { scaleX: 0.975 }] : undefined },
  subtitle: { color: '#444748', fontSize: 14, lineHeight: 23, textAlign: 'center', marginTop: 8, marginBottom: 22,
    transform: Platform.OS === 'web' ? [{ translateY: -2 }] : undefined },
  poppins: { fontFamily: 'Poppins-Regular' },
  inter: { fontFamily: 'Inter-Regular' },
  interMedium: { fontFamily: 'Inter-Medium' },
  jakarta: { fontFamily: 'PlusJakartaSans_400Regular' },
  jakartaSemibold: { fontFamily: 'PlusJakartaSans_600SemiBold' },
  semibold: { fontWeight: '600' },
  field: { gap: 2, marginBottom: 16 },
  label: { fontSize: 12, lineHeight: 21, color: '#1a1c1e' },
  input: { minHeight: 46, borderWidth: 2, borderColor: '#adb5bd', borderRadius: 10, backgroundColor: 'white',
    paddingHorizontal: 12, paddingVertical: 0, color: '#1a1c1e', fontSize: 14, letterSpacing: -0.14 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', minHeight: 46, borderWidth: 2, borderColor: '#adb5bd', borderRadius: 10, backgroundColor: 'white' },
  passwordInput: { flex: 1, paddingLeft: 12, paddingVertical: 0, minHeight: 42, color: '#1a1c1e', fontSize: 14, letterSpacing: -0.14 },
  eyeButton: { minWidth: 40, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  eye: { width: 16, height: 16 },
  forgot: { alignSelf: 'flex-end' },
  helpLink: { color: '#005b9d', fontSize: 12, lineHeight: 19 },
  helpPanel: { backgroundColor: '#f3f6fa', borderRadius: 10, gap: 12, padding: 16, marginVertical: 8 },
  helpBody: { color: '#444748', fontSize: 14, lineHeight: 21 },
  muted: { opacity: 0.55 },
  error: { color: '#b00020', marginVertical: 8 },
  notice: { color: '#17652d', marginVertical: 8 },
  action: { minHeight: 48, borderRadius: 10, overflow: 'hidden', backgroundColor: '#0051ba', alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 14, lineHeight: 20, letterSpacing: -0.14, color: 'white' },
  pressed: { opacity: 0.85 },
  busy: { minHeight: 48, justifyContent: 'center' },
  prompt: { paddingTop: 32, paddingBottom: 16, gap: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' },
  promptText: { color: '#444748', fontSize: 14, lineHeight: 22 },
  switchLink: { color: '#1a1c1d', fontSize: 12, lineHeight: 16, letterSpacing: 0.24, textDecorationLine: 'underline' },
  verified: { gap: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingBottom: 24 },
  shield: { width: 9.333, height: 11.667 },
  footnote: { fontSize: 12, lineHeight: 18, color: '#0051ba' },
  backArea: { position: 'absolute', top: Platform.OS === 'android' ? 32 : 0, left: 12 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  chevron: { width: 10, height: 10, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: '#444748', transform: [{ rotate: '45deg' }] },
});

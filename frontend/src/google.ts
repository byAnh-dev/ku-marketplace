import { Platform, TurboModuleRegistry } from 'react-native';
import { apiBase } from './api';

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const configured = webClientId && (Platform.OS === 'android' || (Platform.OS === 'ios' && iosClientId));

// Importing the SDK eagerly would prevent Expo Go from opening the marketplace.
const sdk: typeof import('@react-native-google-signin/google-signin') | undefined =
  configured && TurboModuleRegistry.get('RNGoogleSignin') ? require('@react-native-google-signin/google-signin') : undefined;

export const googleButton = sdk?.GoogleSigninButton;
sdk?.GoogleSignin.configure({ webClientId, iosClientId, offlineAccess: true });

export async function chooseGoogleAccount() {
  if (!sdk) throw new Error('Google sign-in requires a configured native build.');
  if (!apiBase.startsWith('https://') && !__DEV__) {
    throw new Error('Google sign-in requires an HTTPS marketplace API.');
  }
  const { GoogleSignin } = sdk;
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  if (GoogleSignin.hasPreviousSignIn()) await GoogleSignin.signOut();
  const result = await GoogleSignin.signIn();
  if (result.type === 'cancelled') return null;
  if (!result.data.serverAuthCode) throw new Error('Google did not return a sign-in code. Please try again.');
  return { code: result.data.serverAuthCode, email: result.data.user.email };
}

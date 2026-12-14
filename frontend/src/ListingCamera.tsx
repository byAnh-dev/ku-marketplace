/*
 * ListingCamera.tsx | KU Marketplace | EECS 581
 * Purpose: Request native camera access and scan a listing code.
 * Inputs: Camera permission and QR frames.
 * Outputs: Decoded text or camera guidance.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useState } from 'react';
import { Text } from 'react-native';
import { Action, u } from './MarketUI';

export function ListingCamera({ read }: { read: (code: string) => void }) {
  const { CameraView, useCameraPermissions } = require('expo-camera') as typeof import('expo-camera');
  const [permission, request] = useCameraPermissions();
  const [failed, fail] = useState(false);
  // When the OS blocks further permission prompts, keep the pasted-link path available.
  if (failed || permission?.canAskAgain === false && !permission.granted)
    return <Text style={u.small}>Camera unavailable. Paste a link below, or enable camera access in Settings.</Text>;
  if (!permission?.granted)
    return <Action label="Allow camera access" onPress={() => request().catch(() => fail(true))} />;
  return <CameraView style={{ width:'100%', aspectRatio:1, borderRadius:18, overflow:'hidden' }}
    facing="back" barcodeScannerSettings={{ barcodeTypes:['qr'] }}
    onBarcodeScanned={({data}) => read(data)} onMountError={() => fail(true)} />;
}

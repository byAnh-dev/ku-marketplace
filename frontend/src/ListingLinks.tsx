/*
 * ListingLinks.tsx | KU Marketplace | EECS 581
 * Purpose: Create shareable links and accept recognized listing IDs.
 * Inputs: Listing ID, QR text or incoming URL.
 * Outputs: Share controls and validated listing navigation.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Action, colors, Icon, Sheet, u } from './MarketUI';
import { ListingCamera } from './ListingCamera';

const scheme = 'kumarketplace://listing/';
// Native builds can publish web links when a site is configured. Otherwise
// share the app scheme so a recipient never gets the developer's API host.
function webOrigin() {
  const configured = process.env.EXPO_PUBLIC_WEB_URL;
  if (configured && /^https?:\/\/[\w.:-]+\/?$/.test(configured)) return configured.replace(/\/$/, '');
  return Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.origin : undefined;
}

export function listingLink(id: string) {
  const origin = webOrigin();
  return (origin ? origin + '/?listing=' : scheme) + encodeURIComponent(id);
}

// A scan is only an identifier for our own API. Never navigate to supplied URLs.
export function listingFromLink(value: string) {
  const text = value.trim();
  const origin = webOrigin();
  const prefix = origin && origin + '/?listing=';
  const id = text.startsWith(scheme) ? text.slice(scheme.length) :
    prefix && text.startsWith(prefix) ? text.slice(prefix.length) : '';
  return /^[a-zA-Z0-9_-]{1,96}$/.test(id) ? id : null;
}

export function useListingLinks(open: (id: string) => void) {
  useEffect(() => {
    function receive(url: string | null | undefined) {
      const id = url && listingFromLink(url);
      if (id) open(id);
    }
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.location && listingFromLink(window.location.href)) {
        receive(window.location.href);
        window.history?.replaceState(null, '', window.location.pathname);
      }
      return;
    }
    if (!Linking?.getInitialURL) return;
    let active = true;
    const listener = Linking.addEventListener('url', ({url}) => receive(url));
    Linking.getInitialURL().then(url => { if (active) receive(url); }).catch(() => {});
    return () => { active = false; listener.remove(); };
  }, [open]);
}

function ListingCode({ link }: { link: string }) {
  const { toQR } = require('toqr') as typeof import('toqr');
  const bits = toQR(link);
  const side = Math.sqrt(bits.length);
  const size = side + 8;
  let path = '';
  bits.forEach((bit, i) => {
    if (bit) path += 'M' + (4 + i % side) + ' ' + (4 + Math.floor(i / side)) + 'h1v1h-1z';
  });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size*6 + '" height="' + size*6 +
    '" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="' + path + '"/></svg>';
  return <Image accessibilityLabel="Listing QR code" source={{uri:'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)}}
    style={{width: size*5, maxWidth: '100%', aspectRatio: 1, alignSelf:'center'}} />;
}

export function ShareListing({id, title}: {id: string; title: string}) {
  const [visible, show] = useState(false);
  const [notice, notify] = useState('');
  const link = listingLink(id);
  const web = Platform.OS === 'web';
  async function share() {
    try {
      if (web) await navigator.share({title, url: link});
      else await Share.share({title, message: title + '\n' + link});
    } catch (error) {
      if ((error as Error).name !== 'AbortError') notify('Select the link above to share it manually.');
    }
  }
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Share listing" style={s.button} onPress={() => { notify(''); show(true); }}>
      <Icon name="Share" />
    </Pressable>
    {visible && <Sheet title="Share listing" onClose={() => show(false)}>
      <Text style={u.title}>{title}</Text>
      <ListingCode link={scheme + encodeURIComponent(id)} />
      <Text style={u.small}>Scan from Browse in KU Marketplace or send this link.</Text>
      <Text selectable style={[u.body, {color:colors.blue}]}>{link}</Text>
      {!!notice && <Text accessibilityLiveRegion="polite" style={u.small}>{notice}</Text>}
      {web && <Action kind="primary" label="Copy link" onPress={async () => {
        try { await navigator.clipboard.writeText(link); notify('Link copied'); }
        catch { notify('Select the link above to copy it manually.'); }
      }} />}
      {(!web || typeof navigator?.share === 'function') && <Action label="Share link" onPress={share} />}
      <Action label="Done" onPress={() => show(false)} />
    </Sheet>}
  </>;
}

export function ScanListing({open, back}: {open: (id: string) => void; back: () => void}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const read = useCallback((value: string) => {
    const id = listingFromLink(value);
    if (id) open(id);
    else setError('Use a listing QR code or link from KU Marketplace.');
  }, [open]);
  return <ScrollView contentContainerStyle={u.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
    <View style={u.row}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Browse" style={s.button} onPress={back}><Icon name="Back" /></Pressable>
      <Text accessibilityRole="header" style={u.heading}>Scan a listing</Text>
    </View>
    <Text style={u.body}>Point your camera at a shared listing QR code.</Text>
    <ListingCamera read={read} />
    <Text style={u.title}>Or paste a listing link</Text>
    <TextInput style={u.input} placeholder="Listing link" accessibilityLabel="Listing link" autoCorrect={false}
      autoCapitalize="none" value={input} onChangeText={v => {setInput(v); setError('');}} />
    {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
    <Action kind="primary" label="Open listing" disabled={!input.trim()} onPress={() => read(input)} />
  </ScrollView>;
}
const s = StyleSheet.create({
  button: {width:44,height:44,borderRadius:20,alignItems:'center',justifyContent:'center',backgroundColor:'#f2f5f9'},
});

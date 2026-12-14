/*
 * ProfileScreen.tsx | KU Marketplace | EECS 581
 * Purpose: Edit the signed-in student’s public identity and private preferences.
 * Inputs: Current profile, edits and optional photo.
 * Outputs: Preview, saved session data and field feedback.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { pickAvatar } from './avatarPicker';
import { AvatarSelectionError } from './avatarPhoto';
import { AccountRequestError, classYears, updateProfile, type ProfilePhoto, type PublicUser, type Session, type StudentDetails } from './auth';
import { Action, Chip, colors, Sheet, u } from './MarketUI';
import { OwnSellerIdentity } from './SellerIdentity';
import { pickupLocations } from './listingChoices';
import { BlockedAccounts } from './BlockedAccounts';
import { ProfileAvatar, presets } from './ProfileAvatar';
import { ApiError, myListings } from './api';

type Props = {
  session: Session;
  onSaved: (user: PublicUser) => void;
  onExpired: () => void;
  onListings: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  authError: string;
  footer: ReactNode;
};

export function ProfileScreen(props: Props) {
  const { session: { user }, onListings, onSignOut, signingOut, authError, footer } = props;
  const [editing, setEditing] = useState(false);
  if (editing || user.needsProfileSetup) {
    return <ProfileEditor {...props} close={() => setEditing(false)} />;
  }

  return (
    <>
      <ScrollView contentContainerStyle={[u.page, s.page]}>
        <Text accessibilityRole="header" style={u.heading}>Profile</Text>
        <View style={[u.card, s.card]}>
          <View style={[u.row, { gap: 14 }]}>
            <ProfileAvatar name={user.displayName} avatarURL={user.avatarURL} size={68} />
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <Text style={[u.title, s.name]}><Text style={u.small}>Signed in as </Text>{user.displayName}</Text>
              <Text style={u.body}>{user.email}</Text>
            </View>
          </View>
          <ListingSummary token={props.session.token} onExpired={props.onExpired} />
          <View style={u.wrap}>
            <View style={s.button}><Action label="Seller Studio" kind="primary" disabled={signingOut} onPress={onListings} /></View>
            <View style={s.button}><Action label="Edit Profile" disabled={signingOut} onPress={() => setEditing(true)} /></View>
          </View>
        </View>
        <View style={[u.card, s.details]}>
          <Text style={u.title}>Public seller profile</Text>
          <OwnSellerIdentity key={user.id} session={props.session} onExpired={props.onExpired} />
        </View>
        <View style={[u.card, s.details]}>
          <View style={u.between}>
            <Text style={u.title}>Student details</Text>
            <Text style={u.small}>Only you</Text>
          </View>
          {[['Class year', user.classYear], ['Major', user.major], ['Gender', user.gender], ['Default pickup', user.defaultPickup || pickupLocations[0]]].map(([label, value]) => (
            <View key={label} style={[u.between, s.detailRow]}>
              <Text style={u.body}>{label}</Text>
              <Text style={[value ? u.label : u.small, s.detailValue]}>{value || 'Not set'}</Text>
            </View>
          ))}
        </View>
        <BlockedAccounts token={props.session.token} onExpired={props.onExpired} />
        {!!authError && <Text accessibilityRole="alert" style={u.error}>{authError}</Text>}
        <Action label="Log out" kind="quiet" disabled={signingOut} onPress={onSignOut} />
      </ScrollView>
      {footer}
    </>
  );
}

// Keep inventory loading independent so a catalog failure never blocks profile edits.
function ListingSummary({ token, onExpired }: { token: string; onExpired: () => void }) {
  const [counts, setCounts] = useState<{ active: number; reserved: number; sold: number }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    myListings(token, controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      const totals = { active: 0, reserved: 0, sold: 0 };
      for (const { status } of rows) {
        if (status !== 'deleted') totals[status]++;
      }
      setCounts(totals);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) onExpired();
      else setFailed(true);
    });
    return () => controller.abort();
  }, [token, onExpired]);
  if (failed) return <Text style={u.small}>Listing counts are unavailable.</Text>;
  return (
    <View style={u.row}>
      {(['active', 'reserved', 'sold'] as const).map(status => (
        <View key={status} style={s.stat}>
          <Text style={[u.title, { color: colors.blue }]}>{counts?.[status] ?? '—'}</Text>
          <Text style={u.small}>{status[0].toUpperCase() + status.slice(1)}</Text>
        </View>
      ))}
    </View>
  );
}

// Browser picks own a temporary object URL. Server URLs and device URIs are borrowed.
function releasePreview(uri?: string) {
  if (uri?.startsWith('blob:')) URL.revokeObjectURL(uri);
}

function ProfileEditor({ session: { user, token }, onSaved, onExpired, onSignOut, authError, signingOut, close }: Props & { close: () => void }) {
  const setup = user.needsProfileSetup;
  const [name, setName] = useState(user.displayName);
  const [pickup, setPickup] = useState(user.defaultPickup || pickupLocations[0]);
  const [choosingPickup, setChoosingPickup] = useState(false);
  const [preset, setPreset] = useState<string>();
  const [major, setMajor] = useState(user.major ?? '');
  const [school, setSchool] = useState(user.school ?? '');
  const [year, setYear] = useState(user.expectedGraduationYear ?? '');
  const [gender, setGender] = useState(user.gender ?? '');
  const [classYear, setClassYear] = useState<StudentDetails['classYear']>(user.classYear ?? '');
  const [choosingYear, setChoosingYear] = useState(false);
  // Undefined keeps the saved portrait. Null removes it.
  const [photo, setPhoto] = useState<ProfilePhoto | null>();
  const preview = preset ? 'preset:' + preset : photo === undefined ? user.avatarURL : photo?.uri;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'picking' | 'saving' | null>(null);
  const disabled = !!busy || signingOut;
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => releasePreview(photo?.uri), [photo]);

  async function pick() {
    if (signingOut || inFlight.current) return;
    inFlight.current = true;
    setBusy('picking');
    setError('');
    try {
      const asset = await pickAvatar();
      if (!asset) return;
      if (!mounted.current) { releasePreview(asset.uri); return; }
      setPreset(undefined);
      setPhoto(asset);
    } catch (error) {
      if (mounted.current) setError(error instanceof AvatarSelectionError
        ? error.message : 'Could not open this photo. Check photo access or choose another image.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  // Skip finishes onboarding with the saved identity. The editor keeps the
  // unsaved draft on validation or network errors so the student can retry.
  async function save(skip: boolean) {
    if (signingOut || inFlight.current) return;
    inFlight.current = true;
    setBusy('saving');
    setError('');
    try {
      const updated = skip
        ? await updateProfile(token, user.displayName)
        : await updateProfile(token, name, photo, {
          major, gender, classYear,
          ...(pickup !== (user.defaultPickup || pickupLocations[0]) && { defaultPickup: pickup }),
          ...(preset && { avatarPreset: preset }),
          // Don't republish a detail cleared in another session on an unrelated edit.
          ...(school.trim() !== (user.school ?? '') && { school }),
          ...(year.trim() !== (user.expectedGraduationYear ?? '') && { expectedGraduationYear: year }),
        });
      if (!mounted.current) return;
      onSaved(updated);
      close();
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof AccountRequestError && (failure.status === 401 || failure.status === 403)) {
        onExpired();
        return;
      }
      if (failure instanceof AccountRequestError && failure.status === 422 && photo && failure.message.startsWith('Photo 1 ')) {
        setError(failure.message.includes('corrupt') ? 'Could not read this profile photo. Try a JPEG or PNG copy.'
          : failure.message.replace('Photo 1 ', 'Your profile photo '));
      } else setError(failure instanceof Error ? failure.message : 'Could not save your profile. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={[u.page, s.page]}>
      <Text accessibilityRole="header" style={u.heading}>{setup ? 'Set up your profile' : 'Edit Profile'}</Text>
      <Text style={u.body}>Your name and optional photo appear on your listings.</Text>
      <View style={[u.card, s.details]}>
        <View style={[u.row, { gap: 14 }]}>
          <ProfileAvatar name={name.trim() || user.displayName} avatarURL={preview} size={72} />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={u.wrap}>
              <Action label={preview ? 'Change photo' : 'Add photo'} title={busy === 'picking' ? 'Preparing photo…' : undefined}
                disabled={disabled} onPress={pick} />
              {!!preview && !preview.startsWith('preset:') && <Action label="Remove photo" kind="quiet" disabled={disabled}
                onPress={() => { setPreset(undefined); setPhoto(user.avatarURL ? null : undefined); setError(''); }} />}
            </View>
            <Text style={u.small}>JPEG, PNG or HEIC up to 5 MiB</Text>
          </View>
        </View>
        <View style={u.wrap}>
          {presets.map(item => (
            <Chip key={item.id} label={'Choose ' + item.name + ' avatar'} title={item.icon + ' ' + item.name}
              disabled={disabled} selected={preview === 'preset:' + item.id}
              onPress={() => { setPhoto(undefined); setPreset(item.id); setError(''); }} />
          ))}
          <Chip label="Use initials" selected={!preview} disabled={disabled}
            onPress={() => { setPreset(undefined); setPhoto(user.avatarURL ? null : undefined); setError(''); }} />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={u.label}>Display name</Text>
          <TextInput accessibilityLabel="Display name" style={u.input} editable={!disabled}
            autoCapitalize="words" autoCorrect={false} value={name} onChangeText={setName} />
        </View>
      </View>
      <View style={[u.card, s.details]}>
        <View style={{ gap: 4 }}>
          <Text style={u.title}>Public listing details</Text>
          <Text style={u.small}>Both fields are optional. Anyone viewing your listings can see what you enter. Clear a field and save to hide it.</Text>
        </View>
        <View style={s.field}>
          <Text style={u.label}>School</Text>
          <TextInput accessibilityLabel="School" style={u.input} editable={!disabled} maxLength={100}
            placeholder="e.g. School of Engineering" placeholderTextColor={colors.muted}
            autoCapitalize="words" value={school} onChangeText={setSchool} />
        </View>
        <View style={s.field}>
          <Text style={u.label}>Expected graduation year</Text>
          <TextInput accessibilityLabel="Expected graduation year" style={u.input} editable={!disabled}
            placeholder="YYYY" placeholderTextColor={colors.muted} keyboardType="number-pad"
            value={year} onChangeText={setYear} />
        </View>
      </View>
      <View style={[u.card, s.details]}>
        <View style={{ gap: 4 }}>
          <Text style={u.title}>Default pickup</Text>
          <Text style={u.small}>Only you can see this preference. You can change the location on each new listing.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Default pickup" accessibilityValue={{ text: pickup }}
            disabled={disabled} onPress={() => setChoosingPickup(true)} style={[u.input, u.between]}>
            <Text style={[u.body, { flex: 1 }]}>{pickup}</Text>
            <View style={s.chevron} />
          </Pressable>
        </View>
        <View style={{ gap: 4 }}>
          <Text style={u.title}>Student details</Text>
          <Text style={u.small}>Optional and visible only to you.</Text>
        </View>
        <View style={s.field}>
          <Text style={u.label}>Class year</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Class year" accessibilityValue={{ text: classYear || 'Not set' }}
            disabled={disabled} onPress={() => setChoosingYear(true)} style={[u.input, u.between]}>
            <Text style={[u.body, !classYear && { color: colors.muted }]}>{classYear || 'Select class year'}</Text>
            <View style={s.chevron} />
          </Pressable>
        </View>
        <View style={s.field}>
          <Text style={u.label}>Major</Text>
          <TextInput accessibilityLabel="Major" style={u.input} editable={!disabled} maxLength={100}
            placeholder="e.g. Computer Science" placeholderTextColor={colors.muted} autoCapitalize="words"
            value={major} onChangeText={setMajor} />
        </View>
        <View style={s.field}>
          <Text style={u.label}>Gender</Text>
          <TextInput accessibilityLabel="Gender" style={u.input} editable={!disabled} maxLength={64}
            placeholder="Describe in your own words" placeholderTextColor={colors.muted} autoCorrect={false}
            value={gender} onChangeText={setGender} />
        </View>
      </View>
      {choosingPickup && <Sheet title="Default pickup" onClose={() => setChoosingPickup(false)}>
        <View>
          {pickupLocations.map(place => (
            <Pressable key={place} accessibilityRole="button" accessibilityLabel={place}
              accessibilityState={{ selected: place === pickup }} style={[u.between, s.yearRow]}
              onPress={() => { setPickup(place); setChoosingPickup(false); }}>
              <Text style={[u.body, { flex: 1 }, place === pickup && { color: colors.blue }]}>{place}</Text>
              {place === pickup && <Text style={{ color: colors.blue }}>✓</Text>}
            </Pressable>
          ))}
        </View>
      </Sheet>}
      {choosingYear && <Sheet title="Class year" onClose={() => setChoosingYear(false)}>
        <View>
          {([...classYears, ''] as const).map(year => (
            <Pressable key={year} accessibilityRole="button" accessibilityLabel={year || 'Not set'}
              accessibilityState={{ selected: year === classYear }} style={[u.between, s.yearRow]}
              onPress={() => { setClassYear(year); setChoosingYear(false); }}>
              <Text style={[u.body, year === classYear && { color: colors.blue }]}>{year || 'Not set'}</Text>
              {year === classYear && <Text style={{ color: colors.blue }}>✓</Text>}
            </Pressable>
          ))}
        </View>
      </Sheet>}
      {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
      <Action label="Save" title={busy === 'saving' ? 'Saving…' : 'Save'} kind="primary" disabled={disabled} onPress={() => save(false)} />
      {setup ? (
        <>
          <Action label="Skip for now" disabled={disabled} onPress={() => save(true)} />
          {!!authError && <Text accessibilityRole="alert" style={u.error}>{authError}</Text>}
          <Action label="Log out" kind="quiet" disabled={disabled} onPress={onSignOut} />
        </>
      ) : <Action label="Cancel" kind="quiet" disabled={disabled} onPress={close} />}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: 44, paddingHorizontal: 16 },
  card: { gap: 20, padding: 16 },
  name: { fontSize: 19, lineHeight: 25 },
  stat: { flex: 1, paddingVertical: 10, alignItems: 'center', gap: 3, borderRadius: 10, backgroundColor: colors.pale },
  button: { flexGrow: 1, flexBasis: 122 },
  details: { gap: 14, padding: 16 },
  field: { gap: 6 },
  detailRow: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 },
  detailValue: { flex: 1, textAlign: 'right' },
  yearRow: { minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.line },
  chevron: { width: 8, height: 8, borderRightWidth: 1.5, borderBottomWidth: 1.5, borderColor: colors.muted, transform: [{ rotate: '45deg' }] },
});

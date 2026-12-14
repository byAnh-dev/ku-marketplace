/*
 * MyListings.tsx | KU Marketplace | EECS 581
 * Purpose: Manage seller inventory and initialize new drafts from private preferences.
 * Inputs: Seller session, listing revisions and default pickup.
 * Outputs: Seller Studio, drafts and publication results.
 * First tracked: 2026-12-13 by KU Marketplace team. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { cloneElement, useEffect, useRef, useState, type ComponentProps, type ReactElement } from 'react';
import { ActivityIndicator, Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { File } from 'expo-file-system';
import {
  ApiError,
  createListing,
  CreateListingBody,
  Listing,
  myListings,
  OwnedListing,
  editListing,
  ownedListing,
  PickedPhoto,
} from './api';
import { AddPhotos, PhotoPicker } from './PhotoPicker';
import { EditListingForm } from './EditListingForm';
import { OwnedListingCard } from './OwnedListingCard';
import { Action, Chip, Sheet, TabBar, type Tab, asMoney, u } from './MarketUI';
import { ProfileAvatar } from './ProfileAvatar';
import { MarketplaceStateScreen } from './MarketplaceStateScreen';
import { Image } from 'react-native';
import { photoThumbnailURL } from './api';
import { OfferLoadError, type SellerOffers } from './OffersScreen';
import { listingConditions, pickupLocations } from './listingChoices';

type Props = {
  token: string;
  displayName: string;
  defaultPickup?: string;
  avatarURL?: string | null;
  offers: SellerOffers;
  footer: ReactElement<ComponentProps<typeof TabBar>>;
  onBack: () => void;
  onOpen: (listing: Listing) => void;
  onViewOwned: (id: string) => void;
  onSessionExpired: () => void;
};
type LoadState =
  | { phase: 'loading' }
  | { phase: 'ready'; rows: OwnedListing[] }
  | { phase: 'error'; message: string; expired: boolean };

export function MyListings({ token, offers, displayName, avatarURL, defaultPickup, footer, onBack, onOpen, onViewOwned, onSessionExpired }: Props) {
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [section, setSection] = useState('All');
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Listing | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setState({ phase: 'loading' });
    myListings(token, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setState({ phase: 'ready', rows });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setState({
          phase: 'error',
          message: error instanceof Error ? error.message : 'Could not load your listings.',
          expired: error instanceof ApiError && error.status === 401,
        });
      });
    return () => controller.abort();
  }, [token, attempt]);

  function backToList() {
    setSelected(null);
    setEditing(null);
    setCreating(false);
    setAttempt((n) => n + 1);
  }

  if (editing)
    return (
      <EditListing
        listingId={editing}
        token={token}
        onBack={backToList}
        onSaved={backToList}
        onSessionExpired={onSessionExpired}
      />
    );
  if (selected)
    return (
      <AddPhotos
        listingId={selected.id}
        token={token}
        onBack={backToList}
        onSessionExpired={onSessionExpired}
        onDone={onOpen}
      />
    );
  if (creating)
    return (
      <ListingForm
        defaultPickup={defaultPickup}
        token={token}
        onBack={backToList}
        onSessionExpired={onSessionExpired}
        onSaved={onOpen}
        footer={footer}
      />
    );

  const rows = state.phase === 'ready' ? state.rows : [];
  const active = rows.filter((r) => r.status === 'active'),
    sold = rows.filter((r) => r.status === 'sold');
  const shown = section === 'All' ? rows : rows.filter((r) => r.status === section.toLowerCase());
  if (state.phase === 'error' && !state.expired)
    return <MarketplaceStateScreen kind="error" onAction={() => setAttempt((n) => n + 1)} />;
  if (state.phase === 'error' && state.expired)
    return <MarketplaceStateScreen kind="expired" onAction={onSessionExpired} />;
  return (
    <>
      <ScrollView contentContainerStyle={[u.page, { paddingTop: 82, gap: 20 }]}>
        <View style={u.between}>
          <View>
            <Text accessibilityRole="header" style={u.heading}>
              Seller Studio
            </Text>
            <Text style={u.small}>Manage your campus listings</Text>
          </View>
          <Action
            label="Create listing"
            title="+ New"
            kind="primary"
            disabled={managing}
            onPress={() => setCreating(true)}
          />
        </View>
        <View style={[u.card, { padding: 16, gap: 16 }]}>
          <View style={u.row}>
            <ProfileAvatar name={displayName} avatarURL={avatarURL} size={38} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={2} style={u.title}>{displayName}</Text>
              <Text style={u.small}>Campus seller</Text>
            </View>
            <Text style={u.small}>KU verified</Text>
          </View>
          <View style={u.row}>
            {[
              ['Live', active.length],
              ['Listed Value', asMoney(active.reduce((n, r) => n + r.listing.priceCents, 0))],
              ['Completed', sold.length],
            ].map(([k, v]) => (
              <View key={k} style={[u.card, { flex: 1, padding: 9 }]}>
                <Text style={u.small}>{k}</Text>
                <Text style={u.title}>{state.phase === 'ready' ? v : '—'}</Text>
              </View>
            ))}
          </View>
        </View>
        <OfferLoadError offers={offers} />
        <View style={u.wrap}>
          {['All', 'Active', 'Reserved', 'Sold'].map((v) => (
            <Chip
              key={v}
              label={v + ' listings'}
              title={v}
              selected={section === v}
              disabled={managing}
              onPress={() => setSection(v)}
            />
          ))}
        </View>
        {!!notice && (
          <Text accessibilityLiveRegion="polite" style={u.body}>
            {notice}
          </Text>
        )}
        {state.phase === 'loading' ? (
          <ActivityIndicator accessibilityLabel="Loading my listings" />
        ) : shown.length === 0 ? (
          <Text style={u.body}>You have no listings yet.</Text>
        ) : (
          shown.map((item) => (
            <OwnedListingCard
              key={item.listing.id}
              item={item}
              offers={offers}
              token={token}
              disabled={managing}
              onEdit={() => setEditing(item.listing.id)}
              onOpen={() => onViewOwned(item.listing.id)}
              onPhotos={() => setSelected(item.listing)}
              onBusy={setManaging}
              onSessionExpired={onSessionExpired}
              onReload={() => {
                setNotice('');
                setAttempt((n) => n + 1);
              }}
              onChanged={(updated) => {
                offers.refresh();
                setState((current) =>
                  current.phase === 'ready'
                    ? {
                        phase: 'ready',
                        rows:
                          updated.status === 'deleted'
                            ? current.rows.filter((row) => row.listing.id !== updated.listing.id)
                            : current.rows.map((row) => (row.listing.id === updated.listing.id ? updated : row)),
                      }
                    : current,
                );
                setNotice(updated.status === 'deleted' ? 'Listing deleted.' : 'Listing marked as ' + updated.status + '.');
              }}
            />
          ))
        )}
        <View style={u.card}>
          <Text style={u.title}>Safe exchange zones</Text>
          <Text style={u.small}>Meet buyers in a public campus location.</Text>
        </View>
        <Action label="Back to marketplace" kind="quiet" disabled={managing} onPress={onBack} />
      </ScrollView>
      {footer}
    </>
  );
}

function EditListing({
  listingId,
  token,
  onBack,
  onSaved,
  onSessionExpired,
}: {
  listingId: string;
  token: string;
  onBack: () => void;
  onSaved: () => void;
  onSessionExpired: () => void;
}) {
  const [item, setItem] = useState<OwnedListing | null>(null);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // Fetch the current owner revision when entering the editor or resolving a conflict.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setItem(null);
    ownedListing(listingId, token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setItem(value);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
        if (failure instanceof ApiError && failure.status === 403) setForbidden(true);
        setError(failure instanceof Error ? failure.message : 'Could not load the listing.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [listingId, token, attempt]);
  const reload = () => setAttempt((n) => n + 1);
  if (forbidden) return <MarketplaceStateScreen kind="ownershipDenied" onAction={onBack} />;
  if (!loading && item)
    return (
      <ListingForm
        key={attempt}
        token={token}
        initial={item}
        onBack={onBack}
        onSaved={onSaved}
        onSessionExpired={onSessionExpired}
        onReload={reload}
      />
    );
  return (
    <ScrollView contentContainerStyle={[u.page, { paddingTop: 58 }]}>
      <Button title="Cancel" onPress={onBack} />
      <Text style={u.heading}>Edit Listing</Text>
      {loading ? (
        <ActivityIndicator accessibilityLabel="Loading listing" />
      ) : (
        <>
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
          <Button title="Reload listing" onPress={reload} />
        </>
      )}
    </ScrollView>
  );
}

const conditions = listingConditions;

function dollarsToCents(text: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return NaN;
  const [dollars, cents = ''] = text.split('.');
  return Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
}

// Preserve the first spelling for display while deduplicating tags without regard to case.
function parseFeatureTags(text: string) {
  const tags = new Map<string, string>();
  for (const item of text.split(',')) {
    const tag = item.trim();
    const key = tag.normalize().toLowerCase();
    if (tag && !tags.has(key)) tags.set(key, tag);
  }
  return [...tags.values()];
}

function listingErrors(draft: CreateListingBody, price: string): Record<string, string> {
  const errors: Record<string, string> = {};
  function checkText(field: 'title' | 'description' | 'category' | 'pickupArea', label: string, max: number) {
    if (!draft[field] && field !== 'pickupArea') errors[field] = `${label} is required.`;
    else if (Array.from(draft[field]).length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
  }
  checkText('title', 'Title', 120);
  checkText('description', 'Description', 2000);
  checkText('category', 'Category', 50);
  if (!pickupLocations.includes(draft.pickupArea)) errors.pickupArea = 'Choose a pickup location.';
  if (!conditions.includes(draft.condition)) errors.condition = 'Choose a condition.';
  if (!price) errors.priceCents = 'Price is required.';
  else if (Number.isNaN(draft.priceCents))
    errors.priceCents = 'Enter a price in dollars with up to two decimal places.';
  else if (!Number.isSafeInteger(draft.priceCents) || draft.priceCents < 1 || draft.priceCents > 10_000_000) {
    errors.priceCents = 'Price must be between $0.01 and $100,000.00.';
  }
  const original = draft.originalPriceCents;
  if (original != null) {
    if (Number.isNaN(original)) {
      errors.originalPriceCents = 'Enter the original price in dollars with up to two decimal places.';
    } else if (!Number.isSafeInteger(original) || original < 1 || original > 10_000_000) {
      errors.originalPriceCents = 'Original price must be between $0.01 and $100,000.00.';
    } else if (!errors.priceCents && original < draft.priceCents) {
      errors.originalPriceCents = 'Original price must be at least the listing price.';
    }
  }
  if (draft.featureTags && (draft.featureTags.length > 6 || draft.featureTags.some(tag => Array.from(tag).length > 32))) {
    errors.featureTags = 'Use up to 6 tags with 32 characters or fewer each.';
  }
  return errors;
}

function ListingForm({
  defaultPickup,
  token,
  onBack,
  onSaved,
  onSessionExpired,
  initial,
  footer,
  onReload,
}: {
  token: string;
  onBack: () => void;
  onSaved: (listing: Listing) => void;
  onSessionExpired: () => void;
  initial?: OwnedListing;
  defaultPickup?: string;
  footer?: ReactElement<ComponentProps<typeof TabBar>>;
  onReload?: () => void;
}) {
  const [title, setTitle] = useState(initial?.listing.title ?? '');
  const [description, setDescription] = useState(initial?.listing.description ?? '');
  const [price, setPrice] = useState(initial ? (initial.listing.priceCents / 100).toFixed(2) : '');
  const initialOriginal = initial?.listing.originalPriceCents;
  const [originalPrice, setOriginalPrice] = useState(initialOriginal == null ? '' : (initialOriginal / 100).toFixed(2));
  const initialTags = initial?.listing.featureTags?.join(', ') ?? '';
  const [tags, setTags] = useState(initialTags);
  const [category, setCategory] = useState(initial?.listing.category ?? '');
  const [condition, setCondition] = useState(initial?.listing.condition ?? 'Good');
  // A draft snapshots the preference once. Edits always retain the published pickup.
  const startingPickup = initial?.listing.pickupArea ||
    (defaultPickup && pickupLocations.includes(defaultPickup) ? defaultPickup : pickupLocations[0]);
  const [pickupArea, setPickupArea] = useState(startingPickup);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const inFlight = useRef(false);
  const [gate, setGate] = useState<'createLimited' | 'ownershipDenied' | null>(null);
  const [cooldown, setCooldown] = useState<number>();
  const [destination, setDestination] = useState<Tab | null>(null);
  const [needsReload, setNeedsReload] = useState(false);

  const priceText = price.trim();
  const draft: CreateListingBody = {
    title: title.trim(),
    description: description.trim(),
    category: category.trim(),
    condition,
    priceCents: dollarsToCents(priceText),
    pickupArea: pickupArea.trim(),
  };
  // An omitted extra preserves stored data. Null or an empty list explicitly clears a prior value.
  if (originalPrice.trim()) draft.originalPriceCents = dollarsToCents(originalPrice.trim());
  else if (initialOriginal != null) draft.originalPriceCents = null;
  if (tags !== initialTags) {
    const parsed = parseFeatureTags(tags);
    if (parsed.length || initialTags) draft.featureTags = parsed;
  }
  const errors = listingErrors(draft, priceText);

  const invalidEdit = !!initial && Object.keys(errors).length > 0;
  // Block duplicate submissions while the picker or a previous save still owns the draft.
  async function publish() {
    if ((initial && initial.status !== 'active') || inFlight.current || picking || needsReload) return;
    setError('');
    setFields(errors);
    if (Object.keys(errors).length > 0) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const listing = initial
        ? (await editListing(initial.listing.id, draft, initial.revision, token)).listing
        : await createListing(
            draft,
            token,
            photos.map((photo) => photo.file ?? new File(photo.uri)),
          );
      onSaved(listing);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        onSessionExpired();
        return;
      }
      if (failure instanceof ApiError) {
        setFields(failure.fieldErrors);
        if (initial && failure.status === 403) {
          setGate('ownershipDenied');
          return;
        }
        if (!initial && failure.status === 429) {
          setCooldown(failure.retryAfterSeconds);
          setGate('createLimited');
          return;
        }
        if (initial && [403, 404, 409, 428].includes(failure.status)) setNeedsReload(true);
      }
      setError(failure instanceof Error ? failure.message : 'Could not save the listing.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (gate)
    return (
      <MarketplaceStateScreen
        kind={gate}
        onAction={onBack}
        detail={gate === 'createLimited' && cooldown ? 'Try again in ' + Math.ceil(cooldown / 60) + ' min.' : undefined}
      />
    );
  function leave(tab: Tab) {
    if (tab === 'Listings') onBack();
    else footer?.props.change(tab);
  }
  function changeTab(tab: Tab) {
    if (busy || picking) return;
    if (title || description || price || originalPrice || tags || category ||
        pickupArea !== startingPickup || condition !== 'Good' || photos.length) {
      setDestination(tab);
      return;
    }
    leave(tab);
  }
  const photoControls = initial ? (
    <View style={{ gap: 8 }}>
      <Text style={u.label}>Photos</Text>
      <Text style={u.small}>{initial.listing.photoURLs.length} of 5 added. Manage photos from Seller Studio.</Text>
      <ScrollView horizontal contentContainerStyle={u.row}>
        {initial.listing.photoURLs.map((uri) => (
          <Image
            key={uri}
            accessibilityLabel="Listing photo"
            source={{ uri: photoThumbnailURL(uri) }}
            style={{ width: 72, height: 72, borderRadius: 10 }}
          />
        ))}
      </ScrollView>
    </View>
  ) : (
    <PhotoPicker photos={photos} onChange={setPhotos} disabled={busy} onPickingChange={setPicking} />
  );
  return (
    <>
      <EditListingForm
        creating={!initial}
        title={title}
        description={description}
        price={price}
        originalPrice={originalPrice}
        tags={tags}
        category={category}
        condition={condition}
        pickupArea={pickupArea}
        setPickupArea={setPickupArea}
        setTitle={setTitle}
        setDescription={setDescription}
        setPrice={setPrice}
        setOriginalPrice={setOriginalPrice}
        setTags={setTags}
        setCategory={setCategory}
        setCondition={setCondition}
        photos={photoControls}
        busy={busy || picking}
        saveDisabled={invalidEdit}
        inactive={initial && initial.status !== 'active' ? initial.status : undefined}
        needsReload={needsReload}
        error={error}
        fields={initial ? { ...fields, ...errors } : fields}
        onBack={onBack}
        onReload={onReload}
        onSave={publish}
      />
      {footer && cloneElement(footer, { change: changeTab, disabled: busy || picking })}
      {destination && (
        <Sheet title="Discard this draft?" onClose={() => setDestination(null)}>
          <Text style={u.body}>Leaving this form will discard your unpublished listing.</Text>
          <Action label="Keep editing" onPress={() => setDestination(null)} />
          <Action
            label="Discard draft"
            kind="danger"
            onPress={() => {
              const tab = destination;
              setDestination(null);
              leave(tab);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 12, gap: 12 },
  heading: { fontSize: 30, fontWeight: '700', color: '#152f52' },
  body: { color: '#263745', fontSize: 16 },
  error: { color: '#b3261e', fontSize: 15 },
  input: {
    borderWidth: 1,
    borderColor: '#9aa7b5',
    borderRadius: 8,
    backgroundColor: 'white',
    padding: 12,
    color: '#152f52',
  },
  card: { borderRadius: 12, backgroundColor: 'white', padding: 14, gap: 8 },
  conditions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
});

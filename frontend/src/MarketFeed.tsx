/*
 * MarketFeed.tsx | KU Marketplace | EECS 581
 * Purpose: Browse, search and refine the live catalog.
 * Inputs: Query, filters and account actions.
 * Outputs: Listing cards, navigation and search feedback.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useState } from 'react';
import { Image as SymbolImage } from 'expo-image';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Listing, ListingFilters, ListingPage, ListingSort, photoThumbnailURL, search } from './api';
import { postedLabel } from './dates';
import { listingCategories, listingConditions, pickupLocations } from './listingChoices';
import { Action, asMoney, Chip, colors, fonts, Icon, Sheet, u } from './MarketUI';
import { MarketplaceStateScreen } from './MarketplaceStateScreen';
import { ProfileAvatar } from './ProfileAvatar';
import { BrowseNotifications } from './BrowseNotifications';
import type { Conversation } from './messaging';

type Draft = { pickupArea: string; category: string; condition: string; min: string; max: string };
type Props = {
  footer: React.ReactNode;
  query: string;
  setQuery: (v: string) => void;
  filters: ListingFilters;
  setFilters: (v: ListingFilters) => void;
  sort: ListingSort;
  setSort: (v: ListingSort) => void;
  open: (id: string) => void;
  owned: string[];
  saving: boolean;
  saved: string[];
  toggle: (id: string) => void;
  notice?: string;
  sessionNotice?: React.ReactNode;
  openRules: () => void;
  profile: () => void;
  messages: () => void;
  token?: string;
  unreadCount?: number;
  openThread?: (conversation: Conversation) => void;
  scan?: () => void;
  liveToday?: boolean;
  onLiveTodayChange?: (value: boolean) => void;
  name?: string;
  avatarURL?: string | null;
};
export const marketplaceCategories = [
  ...new Set([
    'Textbooks',
    'Furniture',
    'Electronics',
    'Dorm',
    'Clothing',
    'School supplies',
    'Other',
    ...listingCategories.map(([, v]) => v),
  ]),
];
const shortcuts = [
  ['◉', 'All'],
  ['📚', 'Textbooks'],
  ['🛋', 'Dorm'],
  ['🎧', 'Electronics'],
  ['🪑', 'Furniture'],
  ['👕', 'Clothing'],
];
type FeedSort = ListingSort | 'suggested';
const sortOptions: [FeedSort, string][] = [
  ['newest', 'Newest'],
  ['price_asc', 'Lowest price'],
  ['price_desc', 'Highest price'],
];
const dollars = (value?: number) => (value === undefined ? '' : String(value / 100));
const draftFor = (f: ListingFilters): Draft => ({
  pickupArea: f.pickupArea || '',
  category: f.category || '',
  condition: f.condition || '',
  min: dollars(f.minPriceCents),
  max: dollars(f.maxPriceCents),
});
function validate(d: Draft) {
  if ([d.min, d.max].some((s) => s.trim() && !/^\d+(\.\d{1,2})?$/.test(s.trim())))
    return 'Enter prices like 10 or 10.50.';
  if (d.min.trim() && d.max.trim() && Number(d.min) > Number(d.max)) return "Minimum can't be higher than maximum";
  return '';
}
export function MarketFeed(p: Props) {
  const [localToday, setLocalToday] = useState(false);
  const liveToday = p.liveToday ?? localToday;
  const setLiveToday = p.onLiveTodayChange ?? setLocalToday;
  const [suggest, setSuggest] = useState(true);
  const [page, setPage] = useState(1),
    [attempt, retry] = useState(0),
    [busy, setBusy] = useState(true),
    [failed, setFailed] = useState(false);
  const [result, setResult] = useState<ListingPage>(),
    [sheet, setSheet] = useState<'filters' | 'sort' | 'notifications' | null>(null);
  const unread = p.token && p.unreadCount && p.unreadCount > 0 ? p.unreadCount : 0;
  const [draft, setDraft] = useState(() => draftFor(p.filters));
  const validation = validate(draft),
    count = Object.values(p.filters).filter((v) => v !== undefined && v !== '').length;
  // Only rank within a server page. Avoid extra detail lookups for private saves.
  const items = result?.items ?? [];
  const categories = new Set(items.filter(item => p.saved.includes(item.id)).map(item => item.category));
  const canSuggest = !liveToday && !p.query.trim() && !p.filters.category && categories.size > 0;
  const options: [FeedSort, string][] = canSuggest ? [['suggested', 'Suggested'], ...sortOptions] : sortOptions;
  const sort = canSuggest && suggest && p.sort === 'newest' ? 'suggested' : p.sort;
  const listings = sort === 'suggested'
    ? [...items].sort((a, b) => Number(categories.has(b.category)) - Number(categories.has(a.category)))
    : items;
  // Keep an explicit sort choice when a later page contains different saved categories.
  function chooseSort(value: FeedSort) {
    setPage(1);
    setSuggest(value === 'suggested');
    p.setSort(value === 'suggested' ? 'newest' : value);
    setSheet(null);
  }
  // A slower request from a previous page must not overwrite the newest filter results.
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailed(false);
    search(p.query, page, p.filters, p.sort, controller.signal, liveToday)
      .then((r) => {
        if (!controller.signal.aborted) setResult(r);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [p.query, page, p.filters, p.sort, attempt, liveToday]);
  function setFilter(f: ListingFilters) {
    setPage(1);
    p.setFilters(f);
  }
  function showFilters() {
    setDraft(draftFor(p.filters));
    setSheet('filters');
  }
  // Commit all draft selections together. Dismissing the sheet leaves the applied filters intact.
  function apply() {
    if (validation) return;
    setFilter({
      pickupArea: draft.pickupArea || undefined,
      category: draft.category || undefined,
      condition: draft.condition || undefined,
      minPriceCents: draft.min.trim() ? Math.round(Number(draft.min) * 100) : undefined,
      maxPriceCents: draft.max.trim() ? Math.round(Number(draft.max) * 100) : undefined,
    });
    setSheet(null);
  }
  if (failed) return <MarketplaceStateScreen kind="error" onAction={() => retry((a) => a + 1)} />;
  return (
    <View style={u.fill}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
        <View style={u.between}>
          <View style={[u.row, { flex: 1 }]}>
            <View style={s.pin}>
              <SymbolImage accessible={false} source={require('../assets/market-design/pin.svg')} style={s.icon} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={u.small}>Campus Pickup</Text>
              <Text accessibilityRole="header" style={s.campus}>KU Lawrence Campus</Text>
            </View>
          </View>
          <View style={u.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="Open inbox"
              accessibilityHint={unread ? `Notifications, ${unread} unread` : 'Show notifications'}
              onPress={() => setSheet('notifications')} style={s.round}>
              <SymbolImage accessible={false} source={require('../assets/market-design/browse-bell.svg')} style={s.icon} />
              {unread > 0 && <Text style={s.badge}>{unread > 99 ? '99+' : unread}</Text>}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Open account" onPress={p.profile} style={s.round}>
              {p.name ? (
                <ProfileAvatar name={p.name} avatarURL={p.avatarURL} size={34} />
              ) : (
                <Icon name="Profile" size={18} />
              )}
            </Pressable>
          </View>
        </View>
        {p.sessionNotice}
        {!!p.notice && (
          <Text accessibilityRole="alert" style={u.error}>
            {p.notice}
          </Text>
        )}
        <View style={s.search}>
          <SymbolImage accessible={false} source={require('../assets/market-design/browse-search.svg')} style={s.icon} />
          <TextInput
            accessibilityLabel="Search listings"
            style={s.searchInput}
            placeholder="Search campus listings"
            value={p.query}
            onChangeText={(v) => {
              setPage(1);
              p.setQuery(v);
            }}
          />
          {!!p.query && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              style={s.searchAction}
              onPress={() => {
                setPage(1);
                p.setQuery('');
              }}
            >
              <Text style={u.title}>×</Text>
            </Pressable>
          )}
          {p.scan && (
            <Pressable accessibilityRole="button" accessibilityLabel="Scan listing" onPress={p.scan} style={s.searchAction}>
              <SymbolImage accessible={false} source={require('../assets/market-design/browse-scan.svg')} style={s.icon} />
            </Pressable>
          )}
        </View>
        <ScrollView horizontal={Platform.OS !== 'web'} showsHorizontalScrollIndicator={false}
          contentContainerStyle={[Platform.OS === 'web' && u.wrap, s.categories]}>
          {shortcuts.map(([glyph, v]) => {
            const active = v === (p.filters.category || 'All');
            const photo = result?.items.find((i) => i.category === v && i.photoURLs[0])?.photoURLs[0];
            return (
              <Pressable
                key={v}
                accessibilityRole="button"
                accessibilityLabel={'Browse ' + v}
                accessibilityState={{ selected: active }}
                onPress={() => setFilter({ ...p.filters, category: v === 'All' ? undefined : v })}
                style={s.shortcut}
              >
                <View style={[s.tile, active && s.tileActive]}>
                  {photo ? (
                    <Image source={{ uri: photoThumbnailURL(photo) }} style={s.categoryPhoto} />
                  ) : (
                    <Text style={{ fontSize: 23 }}>{glyph}</Text>
                  )}
                </View>
                <Text style={s.categoryLabel}>{v}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View accessibilityRole="tablist" style={s.tabs}>
          {['For You', 'Live Today'].map((label, index) => {
            const today = index === 1;
            const selected = liveToday === today;
            return (
              <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label}
                accessibilityState={{ selected }} style={[s.tab, selected && s.selectedTab]}
                onPress={() => { setPage(1); setLiveToday(today); }}>
                {today && <View style={s.dot} />}
                <Text style={[s.tabLabel, selected && { color: colors.blue }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={[u.between, { flexWrap: 'wrap' }]}>
          <View style={u.row}>
            <Chip
              label="Filters"
              title={count ? 'Filters · ' + count : 'Filters'}
              onPress={showFilters}
              selected={!!count}
            />
            {Platform.OS === 'web' ? (
              <label className="market-sort" style={{ flexDirection: 'row', alignItems: 'center', fontSize: 12 }}>Sort by
                <select value={sort} onChange={event => chooseSort(event.currentTarget.value as FeedSort)}>
                  {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            ) : <Chip
              label="Sort"
              title={options.find(([v]) => v === sort)?.[1] + ' ↓'}
              onPress={() => setSheet('sort')}
            />}
          </View>
          <Text style={u.small}>
            {count ? count + ' applied' : result ? result.items.length + (result.hasMore ? '+' : '') + ' listings' : ''}
          </Text>
        </View>
        {count > 0 && <View style={[u.wrap, { alignItems: 'center' }]}>
          {!!p.filters.pickupArea && <Chip selected label="Remove pickup filter"
            title={p.filters.pickupArea + ' ×'} onPress={() => setFilter({ ...p.filters, pickupArea: undefined })} />}
          <Action label="Clear filters" kind="quiet" onPress={() => setFilter({})} />
        </View>}
        {busy ? (
          <ActivityIndicator accessibilityLabel="Loading listings" />
        ) : (
          result && (
            <>
              <View style={s.grid}>
                {listings.map((item) => (
                  <ListingCard
                    key={item.id}
                    item={item}
                    open={() => p.open(item.id)}
                    saved={p.saved.includes(item.id)}
                    saving={p.saving}
                    toggle={p.owned.includes(item.id) ? undefined : () => p.toggle(item.id)}
                  />
                ))}
              </View>
              {!result.items.length && (
                <Text style={u.body}>
                  {count
                    ? 'No listings match these filters.'
                    : p.query.trim()
                      ? 'No matching items. Try another keyword.'
                      : liveToday ? 'No listings posted today yet.' : 'No active listings yet.'}
                </Text>
              )}
              <View style={u.between}>
                {page > 1 && <Action label="Previous page" onPress={() => setPage(page - 1)} />}
                {result.hasMore && <Action label="Next page" onPress={() => setPage(page + 1)} />}
              </View>
            </>
          )
        )}
        <Action label="Marketplace rules" kind="quiet" onPress={p.openRules} />
      </ScrollView>
      {sheet === 'notifications' && (
        <Sheet title="Notifications" onClose={() => setSheet(null)}>
          {p.token ? (
            <BrowseNotifications key={p.token + ':' + unread} token={p.token} open={conversation => {
              setSheet(null);
              if (p.openThread) p.openThread(conversation);
              else p.messages();
            }} />
          ) : <Text style={u.body}>Sign in to see unread messages about listings.</Text>}
          <Action label={p.token ? 'View all messages' : 'Sign in to view messages'} kind="primary"
            onPress={() => { setSheet(null); p.messages(); }} />
        </Sheet>
      )}
      {sheet === 'filters' && (
        <Sheet title="Filters" onClose={() => setSheet(null)}>
          {/* Only a listing’s published pickup is searchable. Keep the seller’s
              private default independent of a buyer’s current filter. */}
          <Text style={u.label}>Pickup location</Text>
          <View style={u.wrap}>
            {['', ...pickupLocations].map(place => (
              <Chip key={place || 'any'} label={place || 'Any location'}
                selected={draft.pickupArea === place}
                onPress={() => setDraft({ ...draft, pickupArea: place })} />
            ))}
          </View>
          <Text style={u.label}>Category</Text>
          <View style={u.wrap}>
            {marketplaceCategories.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={draft.category === v}
                onPress={() => setDraft({ ...draft, category: draft.category === v ? '' : v })}
              />
            ))}
          </View>
          <Text style={u.label}>Price</Text>
          <View testID="price-range" style={u.row}>
            {(['min', 'max'] as const).map((k) => (
              <View key={k} style={{ flex: 1, gap: 4 }}>
                <Text style={u.small}>{k === 'min' ? 'Min' : 'Max'}</Text>
                <TextInput
                  accessibilityLabel={k === 'min' ? 'Minimum price' : 'Maximum price'}
                  keyboardType="decimal-pad"
                  style={[u.input, !!validation && { borderColor: colors.red }]}
                  value={draft[k]}
                  placeholder="$"
                  onChangeText={(val) => setDraft({ ...draft, [k]: val })}
                />
              </View>
            ))}
          </View>
          {!!validation && (
            <Text accessibilityRole="alert" style={u.error}>
              {validation}
            </Text>
          )}
          <Text style={u.small}>Prices include both boundaries.</Text>
          <Text style={u.label}>Condition</Text>
          <View style={u.wrap}>
            {listingConditions.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={draft.condition === v}
                onPress={() => setDraft({ ...draft, condition: draft.condition === v ? '' : v })}
              />
            ))}
          </View>
          <View style={u.between}>
            <Action label="Reset filters" title="Clear filters" kind="quiet" onPress={() => setDraft(draftFor({}))} />
            <Action label="Apply filters" title="Show results" kind="primary" disabled={!!validation} onPress={apply} />
          </View>
        </Sheet>
      )}
      {sheet === 'sort' && (
        <Sheet title="Sort" onClose={() => setSheet(null)}>
          {options.map(([key, label]) => (
            <Chip
              key={key}
              label={label}
              selected={sort === key}
              onPress={() => chooseSort(key)}
            />
          ))}
        </Sheet>
      )}
      {p.footer}
    </View>
  );
}
function ListingCard({
  item,
  open,
  saved,
  saving,
  toggle,
}: {
  item: Listing;
  open: () => void;
  saved: boolean;
  saving: boolean;
  toggle?: () => void;
}) {
  return (
    <View style={s.card}>
      <Pressable accessibilityRole="button" accessibilityLabel={item.title} onPress={open}>
        <View style={s.cover}>
          {item.photoURLs[0] ? (
            <Image resizeMode="contain" source={{ uri: photoThumbnailURL(item.photoURLs[0]) }} style={s.photo} />
          ) : (
            <Icon name="Box" color={colors.muted} size={32} />
          )}
        </View>
        <Text style={s.cardPrice}>{asMoney(item.priceCents)}</Text>
        <Text numberOfLines={2} style={s.cardName}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={u.small}>
          {item.pickupArea} · {item.condition}
        </Text>
        {!!item.postedAt && (
          <Text numberOfLines={1} style={s.date}>
            {postedLabel(item.postedAt)}
          </Text>
        )}
      </Pressable>
      {toggle && <Pressable
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={(saved ? 'Unsave ' : 'Save ') + item.title}
        accessibilityState={{ selected: saved }}
        onPress={toggle}
        style={s.heart}
      >
        <Icon name="Saved" color={saved ? colors.blue : colors.muted} size={16} />
      </Pressable>}
    </View>
  );
}
const s = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 18, gap: 14 },
  campus: { fontFamily: fonts.bold, fontSize: 16, color: colors.ink, letterSpacing: -0.45 },
  pin: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.pale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { width: 22, height: 22 },
  badge: {
    position: 'absolute', top: -2, right: -2, minWidth: 18, lineHeight: 16, paddingHorizontal: 4,
    textAlign: 'center', fontFamily: fonts.bold, fontSize: 10, borderRadius: 10, overflow: 'hidden',
    borderWidth: 1, borderColor: 'white', backgroundColor: colors.red, color: 'white',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 12,
    paddingRight: 4,
    height: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: '#f8f9fb',
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, color: colors.ink, fontSize: 14 },
  searchAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  categories: { flexGrow: 1, justifyContent: 'space-between', gap: 4 },
  shortcut: { minWidth: 44, alignItems: 'center', gap: 5 },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#edf2fa',
    borderWidth: 2,
    borderColor: 'transparent',
    overflow: 'hidden',
  },
  tileActive: { borderColor: colors.blue, backgroundColor: '#e6efff' },
  categoryPhoto: { width: 40, height: 40, borderRadius: 11 },
  categoryLabel: { fontFamily: fonts.semibold, fontSize: 10, color: colors.ink },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.line },
  tab: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderBottomWidth: 2, borderColor: 'transparent',
  },
  selectedTab: { borderColor: colors.blue },
  tabLabel: { fontFamily: fonts.bold, color: colors.muted, fontSize: 15 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.red },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  card: { width: '48.5%', gap: 6 },
  cover: {
    width: '100%',
    aspectRatio: 1.02,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: '#eff2f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photo: { width: '100%', height: '100%' },
  heart: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 29,
    height: 29,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'white',
  },
  cardPrice: { fontFamily: fonts.bold, fontSize: 17, color: colors.blue, marginTop: 7 },
  cardName: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 19, color: colors.ink },
  date: { fontFamily: fonts.regular, fontSize: 10, color: colors.muted },
});

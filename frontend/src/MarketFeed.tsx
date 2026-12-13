import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Listing, ListingFilters, ListingPage, ListingSort, photoThumbnailURL, search } from './api';
import { postedLabel } from './dates';
import { listingCategories, listingConditions } from './listingChoices';
import { Action, asMoney, Chip, colors, fonts, Icon, Sheet, u } from './MarketUI';
import { MarketplaceStateScreen } from './MarketplaceStateScreen';

type Draft = { category: string; condition: string; min: string; max: string };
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
  name?: string;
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
const sortOptions: [ListingSort, string][] = [
  ['newest', 'Newest'],
  ['price_asc', 'Lowest price'],
  ['price_desc', 'Highest price'],
];
const dollars = (value?: number) => (value === undefined ? '' : String(value / 100));
const draftFor = (f: ListingFilters): Draft => ({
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
  const [page, setPage] = useState(1),
    [attempt, retry] = useState(0),
    [busy, setBusy] = useState(true),
    [failed, setFailed] = useState(false);
  const [result, setResult] = useState<ListingPage>(),
    [sheet, setSheet] = useState<'filters' | 'sort' | null>(null);
  const [draft, setDraft] = useState(() => draftFor(p.filters));
  const validation = validate(draft),
    count = Object.values(p.filters).filter((v) => v !== undefined && v !== '').length;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailed(false);
    search(p.query, page, p.filters, p.sort, controller.signal)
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
  }, [p.query, page, p.filters, p.sort, attempt]);
  function setFilter(f: ListingFilters) {
    setPage(1);
    p.setFilters(f);
  }
  function showFilters() {
    setDraft(draftFor(p.filters));
    setSheet('filters');
  }
  function apply() {
    if (validation) return;
    setFilter({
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
          <View style={u.row}>
            <View style={s.crest}>
              <Icon name="Shield" size={20} color={colors.blue} />
            </View>
            <Text accessibilityRole="header" style={s.brand}>
              KU Marketplace
            </Text>
          </View>
          <View style={u.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="Open inbox" onPress={p.messages} style={s.round}>
              <Icon name="Messages" size={18} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Open account" onPress={p.profile} style={s.round}>
              {p.name ? <Text style={u.label}>{p.name.slice(0, 1)}</Text> : <Icon name="Profile" size={18} />}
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
          <Icon name="Browse" size={18} />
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
              onPress={() => {
                setPage(1);
                p.setQuery('');
              }}
            >
              <Text style={u.title}>×</Text>
            </Pressable>
          )}
        </View>
        <ScrollView horizontal={Platform.OS !== 'web'} showsHorizontalScrollIndicator={false}
          contentContainerStyle={[s.categories, Platform.OS === 'web' && u.wrap]}>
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
                <View style={[s.circle, active && s.circleActive]}>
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
        <View style={[u.between, { flexWrap: 'wrap' }]}>
          <View style={u.row}>
            <Chip
              label="Filters"
              title={count ? 'Filters · ' + count : 'Filters'}
              onPress={showFilters}
              selected={!!count}
            />
            {Platform.OS === 'web' ? (
              <label className="market-sort">Sort by
                <select value={p.sort} onChange={event => { setPage(1); p.setSort(event.currentTarget.value as ListingSort); }}>
                  {sortOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            ) : <Chip
              label="Sort"
              title={sortOptions.find(([v]) => v === p.sort)?.[1] + ' ↓'}
              onPress={() => setSheet('sort')}
            />}
          </View>
          <Text style={u.small}>
            {count ? count + ' applied' : result ? result.items.length + (result.hasMore ? '+' : '') + ' listings' : ''}
          </Text>
        </View>
        {count > 0 && <Action label="Clear filters" kind="quiet" onPress={() => setFilter({})} />}
        {busy ? (
          <ActivityIndicator accessibilityLabel="Loading listings" />
        ) : (
          result && (
            <>
              <View style={s.grid}>
                {result.items.map((item) => (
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
                      : 'No active listings yet.'}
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
      {sheet === 'filters' && (
        <Sheet title="Filters" onClose={() => setSheet(null)}>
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
          {sortOptions.map(([key, label]) => (
            <Chip
              key={key}
              label={label}
              selected={p.sort === key}
              onPress={() => {
                p.setSort(key);
                setPage(1);
                setSheet(null);
              }}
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
  page: { paddingHorizontal: 22, paddingTop: 62, paddingBottom: 18, gap: 18 },
  brand: { fontFamily: fonts.bold, fontSize: 20, color: colors.ink, letterSpacing: -0.65 },
  crest: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.pale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  round: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    height: 48,
    marginTop: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: '#f8f9fb',
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, color: colors.ink, fontSize: 14 },
  categories: { gap: 12, paddingTop: 9, paddingBottom: 14 },
  shortcut: { width: 64, alignItems: 'center', gap: 7 },
  circle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#edf2fa',
    borderWidth: 2,
    borderColor: 'transparent',
    overflow: 'hidden',
  },
  circleActive: { borderColor: colors.blue, backgroundColor: '#e6efff' },
  categoryPhoto: { width: 56, height: 56, borderRadius: 28 },
  categoryLabel: { fontFamily: fonts.semibold, fontSize: 11, color: colors.ink },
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

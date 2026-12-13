import type { ReactNode } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { Action, Chip, u } from './MarketUI';
import { marketplaceCategories } from './MarketFeed';
import { listingConditions } from './listingChoices';

type Props = {
  title: string;
  description: string;
  price: string;
  category: string;
  condition: string;
  pickupArea: string;
  setTitle: (v: string) => void;
  setDescription: (v: string) => void;
  setPrice: (v: string) => void;
  setCategory: (v: string) => void;
  setCondition: (v: string) => void;
  setPickupArea: (v: string) => void;
  busy: boolean;
  needsReload: boolean;
  saveDisabled: boolean;
  inactive?: string;
  error: string;
  fields: Record<string, string>;
  onBack: () => void;
  onReload?: () => void;
  onSave: () => void;
  creating?: boolean;
  photos?: ReactNode;
};
export function EditListingForm(p: Props) {
  function field(
    label: string,
    key: string,
    value: string,
    set: (s: string) => void,
    placeholder: string,
    maxLength: number,
    accessibilityLabel = label,
  ) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={u.label}>{label}</Text>
        <TextInput
          accessibilityLabel={accessibilityLabel}
          value={value}
          onChangeText={set}
          editable={!p.busy && !p.inactive}
          placeholder={placeholder}
          maxLength={maxLength}
          multiline={key === 'description'}
          keyboardType={key === 'priceCents' ? 'decimal-pad' : 'default'}
          style={[
            u.input,
            key === 'description' && { minHeight: 96, textAlignVertical: 'top', paddingTop: 12 },
            !!p.fields[key] && { borderColor: '#b42335' },
          ]}
        />
        {!!p.fields[key] && (
          <Text accessibilityRole="alert" style={u.error}>
            {p.fields[key]}
          </Text>
        )}
      </View>
    );
  }
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[u.page, { paddingTop: 44, gap: 22 }]}>
      <View style={u.between}>
        <Action
          label={p.creating ? 'Back to my listings' : 'Cancel'}
          title="Cancel"
          kind="quiet"
          disabled={p.busy}
          onPress={p.onBack}
        />
        <Text accessibilityRole="header" style={u.title}>
          {p.creating ? 'Post a Listing' : 'Edit Listing'}
        </Text>
        <Action
          label={p.creating ? 'Publish listing' : 'Save changes'}
          title={p.creating ? 'Publish' : 'Save'}
          disabled={p.busy || p.needsReload || p.saveDisabled || !!p.inactive}
          onPress={p.onSave}
        />
      </View>
      {!!p.inactive && (
        <View style={[u.card, { backgroundColor: '#f4f6f9' }]}>
          <Text style={u.title}>Listing inactive</Text>
          <Text style={u.body}>This listing is {p.inactive} and cannot be edited.</Text>
          <Action label="Reload listing" onPress={p.onReload!} />
        </View>
      )}
      {p.needsReload && (
        <View style={u.card}>
          <Text style={u.title}>Listing changed</Text>
          <Text style={u.body}>{p.error}</Text>
          <Action label="Reload listing" onPress={p.onReload!} />
        </View>
      )}
      {p.creating && p.photos}
      {field('Title', 'title', p.title, p.setTitle, 'What are you selling?', 120)}
      {field(
        'Description',
        'description',
        p.description,
        p.setDescription,
        'Describe the item and its condition.',
        2000,
      )}
      {field('Price ($)', 'priceCents', p.price, p.setPrice, '0.00', 12, 'Price in dollars')}
      <View style={{ gap: 8 }}>
        <Text style={u.label}>Category</Text>
        <View style={u.wrap}>
          {marketplaceCategories.map((v) => (
            <Chip
              key={v}
              label={v}
              selected={p.category === v}
              disabled={p.busy || !!p.inactive}
              onPress={() => p.setCategory(v)}
            />
          ))}
        </View>
        <TextInput
          accessibilityLabel="Category"
          placeholder="Other category"
          editable={!p.busy && !p.inactive}
          value={p.category}
          onChangeText={p.setCategory}
          style={u.input}
          maxLength={50}
        />
        {!!p.fields.category && (
          <Text accessibilityRole="alert" style={u.error}>
            {p.fields.category}
          </Text>
        )}
      </View>
      <View style={{ gap: 8 }}>
        <Text style={u.label}>Condition</Text>
        <View style={u.wrap}>
          {listingConditions.map((v) => (
            <Chip
              key={v}
              label={v === p.condition ? v + ' (selected)' : v}
              title={v}
              selected={p.condition === v}
              onPress={() => p.setCondition(v)}
              disabled={p.busy || !!p.inactive}
            />
          ))}
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <Text style={u.label}>Pickup area (KU Campus)</Text>
        <View style={u.wrap}>
          {['Daisy Hill Dorms', 'KU Union', 'Anschutz Library', 'Wescoe Beach'].map((v) => (
            <Chip
              key={v}
              label={v}
              disabled={p.busy || !!p.inactive}
              selected={v === p.pickupArea}
              onPress={() => p.setPickupArea(v)}
            />
          ))}
        </View>
        <TextInput
          accessibilityLabel="Pickup area"
          placeholder="Other campus location"
          value={p.pickupArea}
          onChangeText={p.setPickupArea}
          editable={!p.busy && !p.inactive}
          style={u.input}
          maxLength={80}
        />
      </View>
      {!p.creating && p.photos}
      <Text style={u.small}>Safety first: arrange pickup at a public campus location.</Text>
      {!!p.error && !p.needsReload && (
        <Text accessibilityRole="alert" style={u.error}>
          {p.error}
        </Text>
      )}
      {Object.entries(p.fields)
        .filter(([k]) => !['title', 'category', 'description', 'priceCents'].includes(k))
        .map(([k, v]) => (
          <Text key={k} style={u.error}>
            {v}
          </Text>
        ))}
      {!p.creating && !p.inactive && !p.needsReload && p.onReload && (
        <Action label="Reload listing" kind="quiet" disabled={p.busy} onPress={p.onReload} />
      )}
      {p.creating && (
        <Action
          label="Publish campus listing"
          title="Publish campus listing"
          kind="primary"
          disabled={p.busy || !!p.inactive}
          onPress={p.onSave}
        />
      )}
    </ScrollView>
  );
}

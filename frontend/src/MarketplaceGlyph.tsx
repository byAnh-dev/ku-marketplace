/*
 * MarketplaceGlyph.tsx | KU Marketplace | EECS 581
 * Purpose: Draw the marketplace action icons.
 * Inputs: Glyph name, tint and size.
 * Outputs: Decorative SVG inside a labelled control.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Expo Image and bundled SVG files.
 */

import { Image } from 'expo-image';
import { colors } from './MarketUI';

// Static paths let Metro include each asset in the offline bundle.
const glyphs = {
  offer: require('../assets/market-design/offer.svg'),
  counter: require('../assets/market-design/counter.svg'),
  chat: require('../assets/market-design/messages.svg'),
  clock: require('../assets/market-design/clock.svg'),
  check: require('../assets/market-design/check.svg'),
  chevron: require('../assets/market-design/chevron.svg'),
  pin: require('../assets/market-design/pin.svg'),
  report: require('../assets/market-design/flag.svg'),
  shield: require('../assets/market-design/shield.svg'),
  wallet: require('../assets/market-design/wallet.svg'),
  prohibited: require('../assets/market-design/prohibited.svg'),
};

export type GlyphName = keyof typeof glyphs;

// The parent control supplies the accessible label so the icon stays silent.
export function MarketplaceGlyph({
  name,
  color = colors.blue,
  size = 22,
}: { name: GlyphName; color?: string; size?: number }) {
  return (
    <Image
      source={glyphs[name]}
      accessible={false}
      contentFit="contain"
      tintColor={color}
      style={{ width: size, height: size }}
    />
  );
}

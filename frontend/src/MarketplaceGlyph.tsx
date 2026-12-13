import { Image } from 'expo-image';
import { colors } from './MarketUI';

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

type Props = { title: string; disabled?: boolean; onPress: () => void };

export function Button({ title, disabled, onPress }: Props) {
  return <button type="button" className="market-button" disabled={disabled} onClick={onPress}>{title}</button>;
}

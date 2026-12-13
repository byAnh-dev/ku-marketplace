type Props = { title: string; disabled?: boolean; onPress: () => void };

export function Button({ title, disabled, onPress }: Props) {
  return <button type="button" className="market-button" disabled={disabled}
    onMouseDown={event => {
      // Keep the button under the pointer while the software keyboard is visible.
      if (document.activeElement?.matches('input, textarea')) event.preventDefault();
    }}
    onClick={onPress}>{title}</button>;
}

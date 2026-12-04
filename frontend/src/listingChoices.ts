// Single source for the choices the create/edit form offers and the marketplace
// filters show. Keeping them in one place is what Requirement 8 means by
// "using the listing form's choices".
export const listingCategories: [string, string][] = [
  ['📚', 'Textbooks'], ['💻', 'Electronics'], ['🛋️', 'Dorm & Living'],
  ['🏀', 'Apparel / Game Day'], ['🎟️', 'Tickets'],
];
export const listingConditions = ['New', 'Like new', 'Good', 'Fair', 'Poor'];

// Requirement 24: pickup points are chosen from this list. The server rejects
// anything else, so this must match backend/Sources/Marketplace/PickupLocations.swift.
export const pickupLocations = [
  'To be arranged', 'Watson Library', 'Anschutz Library', 'Kansas Union', 'Wescoe Beach',
  'Daisy Hill', 'Budig Hall', 'Strong Hall', 'Stauffer-Flint Hall', 'Ambler Student Recreation Center',
];

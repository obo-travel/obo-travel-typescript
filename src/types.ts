/**
 * Argument and result types for the 14 tools of the OBO Travel MCP server.
 *
 * Argument names are the wire names (snake_case), exactly as in the tool
 * reference, so the same objects work for the typed methods, `callTool()`
 * and agent tool calls. `undefined` and `null` values are left out of the
 * request.
 *
 * Result types describe the fields known today. Every field is optional,
 * every object accepts unknown fields, and every top level result keeps the
 * untouched answer in `.raw`, so new server fields never break your code.
 */

/** Any JSON object. */
export type JsonObject = { [key: string]: unknown };

/** An optional argument: `undefined` and `null` are left out of the request. */
type Opt<T> = T | null | undefined;

/** Known fields plus anything the server adds later. */
type Open<T> = T & { [key: string]: unknown };

/** A top level tool result: the known fields plus the raw answer. */
export type WithRaw<T> = T & { readonly raw: JsonObject };

// ---------------------------------------------------------------------------
// Shared argument parts
// ---------------------------------------------------------------------------

/** One room in a list of rooms. */
export interface RoomSpec {
  adults: number;
  /** Ages of the children in this room, 0 to 17. */
  children?: number[];
}

/** Occupancy arguments shared by several tools. */
export interface Occupancy {
  /** Adults per room, 1 to 8, default 2. */
  adults?: Opt<number>;
  /** Children per room, 0 to 4, default 0. */
  children?: Opt<number>;
  /** Age of each child, 0 to 17. */
  children_ages?: Opt<number[]>;
  /** A number of rooms (1 to 8, default 1), or one entry per room. */
  rooms?: Opt<number | RoomSpec[]>;
}

/** A date as `YYYY-MM-DD`. */
export type IsoDate = string;

/** Meal plans the search tools filter on. Other strings are passed through. */
export type MealPlan = "room_only" | "breakfast" | "half_board" | "full_board" | "all_inclusive" | (string & {});

/** Amenities search_hotels filters on. */
export type Amenity =
  | "pool"
  | "spa"
  | "gym"
  | "parking"
  | "pets"
  | "beach"
  | "airport_shuttle"
  | "wifi"
  | "restaurant"
  | "bar"
  | "family"
  | "wheelchair"
  | "ev_charging"
  | "business"
  | "air_conditioning"
  | "kitchen"
  | (string & {});

/** Sort orders of search_hotels; default "recommended". */
export type HotelSort =
  | "recommended"
  | "price_low_to_high"
  | "price_high_to_low"
  | "rating"
  | "distance"
  | "luxury"
  | "value"
  | "price"
  | "stars"
  | (string & {});

/** Travel periods of plan_trips; default "any". */
export type TripWhen =
  | "any"
  | "this_month"
  | "next_month"
  | "in_2_3_months"
  | "within_6_months"
  | "within_12_months"
  | (string & {});

/** Board choices of plan_trips; default "any". */
export type TripBoard = "any" | "breakfast" | "half_board" | "all_inclusive" | (string & {});

/** Themes of get_trip_ideas. */
export type TripTheme = "beach" | "city_break" | "luxury" | "budget" | "culture" | "family" | (string & {});

/** Regions of list_brand_hotels. */
export type BrandRegionName = "europe" | "middle-east" | "asia-pacific" | "americas" | "africa" | (string & {});

// ---------------------------------------------------------------------------
// Shared result parts
// ---------------------------------------------------------------------------

export type Money = Open<{
  amount?: number | null;
  currency?: string | null;
}>;

export type ExtraCharge = Open<{
  name?: string | null;
  amount?: Money | null;
  payable_at?: string | null;
}>;

/** The price block used across results. */
export type Price = Open<{
  total?: Money | null;
  nightly?: Money | null;
  total_usd?: number | null;
  nightly_usd?: number | null;
  /** true, false or null when unknown. */
  taxes_included?: boolean | null;
  /** true, false or null when unknown. */
  fees_included?: boolean | null;
  extra_charges?: ExtraCharge[];
  inclusions_note?: string | null;
}>;

export type Freshness = Open<{
  quoted_at?: string | null;
  age_seconds?: number | null;
  source?: "live" | "cache" | (string & {});
}>;

export type GuestRating = Open<{
  score?: number | null;
  count?: number | null;
}>;

export type HotelRef = Open<{
  hotel_id?: string;
  name?: string;
}>;

export type Penalty = Open<{
  from?: string | null;
  amount?: Money | null;
}>;

export type Cancellation = Open<{
  kind?: string | null;
  deadline?: string | null;
  label?: string | null;
  penalties?: Penalty[];
  refundable?: boolean | null;
}>;

export type Payment = Open<{
  timing?: "pay_now" | "reserve_now_pay_later" | (string & {});
  charge_at?: string | null;
  note?: string | null;
}>;

export type Availability = Open<{
  status?: "available" | "on_request" | "limited" | (string & {});
  rooms_left?: number | null;
}>;

// ---------------------------------------------------------------------------
// search_destinations (catalogue)
// ---------------------------------------------------------------------------

export interface SearchDestinationsArgs {
  /** 2 to 80 characters. Without a query the answer lists covered cities. */
  query?: Opt<string>;
  /** ISO 3166-1 alpha-2 country code. */
  country?: Opt<string>;
  /** -90 to 90. */
  latitude?: Opt<number>;
  /** -180 to 180. */
  longitude?: Opt<number>;
  /** 1 to 12, default 8. */
  limit?: Opt<number>;
}

export type DestinationCandidate = Open<{
  destination_id?: string;
  name?: string;
  type?: "city" | "hotel" | "airport" | "landmark" | "region" | "neighbourhood" | (string & {});
  city?: string | null;
  region?: string | null;
  country?: string | null;
  country_code?: string | null;
  aliases?: string[];
  latitude?: number | null;
  longitude?: number | null;
  distance_km?: number | null;
  confidence?: number | null;
  hotel_count?: number | null;
  search_url?: string | null;
  hotel_id?: string | null;
  stars?: number | null;
}>;

export type DestinationSearch = Open<{
  query?: string | null;
  translated_query?: string | null;
  incomplete?: boolean;
  /**
   * The candidates. Filled from `destinations` when the server sent that
   * list instead (as it does when no query is given).
   */
  candidates: DestinationCandidate[];
  /** The list the server sends when no query is given. */
  destinations?: DestinationCandidate[];
  ambiguous?: boolean;
  count?: number;
  note?: string | null;
}>;

// ---------------------------------------------------------------------------
// search_hotels (live)
// ---------------------------------------------------------------------------

export interface SearchHotelsArgs extends Occupancy {
  check_in: IsoDate;
  check_out: IsoDate;
  destination?: Opt<string>;
  destination_id?: Opt<string>;
  latitude?: Opt<number>;
  longitude?: Opt<number>;
  /** 0.5 to 50. */
  max_distance_km?: Opt<number>;
  /** 0 to 5. */
  min_stars?: Opt<number>;
  /** Each 1 to 5. */
  star_ratings?: Opt<number[]>;
  max_total_price?: Opt<number>;
  min_total_price?: Opt<number>;
  /** 0 to 10. */
  guest_rating_min?: Opt<number>;
  meal_plan?: Opt<MealPlan>;
  refundable_only?: Opt<boolean>;
  hotel_name?: Opt<string>;
  brand?: Opt<string>;
  neighborhood?: Opt<string>;
  amenities?: Opt<Amenity[]>;
  currency?: Opt<string>;
  country?: Opt<string>;
  sort?: Opt<HotelSort>;
  /** 1 to 30, default 15. One page per call. */
  limit?: Opt<number>;
  /** 0 to 1000, default 0. */
  offset?: Opt<number>;
}

export type Recommendation = Open<{
  score?: number | null;
  mode?: string | null;
  reasons?: string[];
}>;

export type HotelResult = Open<{
  hotel_id?: string;
  name?: string;
  stars?: number | null;
  city?: string | null;
  country?: string | null;
  country_code?: string | null;
  distance_km?: number | null;
  guest_rating?: GuestRating | null;
  price?: Price | null;
  board?: string | null;
  free_cancellation_until?: string | null;
  refundable_available?: boolean | null;
  breakfast_available?: boolean | null;
  booking_url?: string | null;
  hotel_url?: string | null;
  photo_url?: string | null;
  freshness?: Freshness | null;
  recommendation?: Recommendation | null;
}>;

export type HotelSearch = Open<{
  results: HotelResult[];
  total?: number | null;
  offset?: number | null;
  /** Pass it as `offset` to get the next page yourself; null on the last page. */
  next_offset?: number | null;
  partial?: boolean;
  freshness?: Freshness | null;
  currency?: string | null;
  nights?: number | null;
  all_results_url?: string | null;
  unrecognized_arguments?: string[];
}>;

// ---------------------------------------------------------------------------
// get_hotel_details (catalogue)
// ---------------------------------------------------------------------------

export interface GetHotelDetailsArgs {
  /** From an earlier result; pass it back exactly as received. */
  hotel_id?: Opt<string>;
}

export type HotelDetails = Open<{
  hotel?: Open<{
    hotel_id?: string;
    name?: string;
    stars?: number | null;
    guest_rating?: GuestRating | null;
    address?: string | null;
    coordinates?: Open<{ lat?: number | null; lng?: number | null }> | null;
    facilities?: string[];
    description?: string | null;
    image_count?: number | null;
    check_in_time?: string | null;
    check_out_time?: string | null;
    rooms?: Array<Open<{ name?: string; max_occupancy?: number | null }>>;
    hotel_url?: string | null;
  }>;
  note?: string | null;
}>;

// ---------------------------------------------------------------------------
// get_hotel_offers (live)
// ---------------------------------------------------------------------------

export interface GetHotelOffersArgs extends Occupancy {
  /** From an earlier result; pass it back exactly as received. */
  hotel_id?: Opt<string>;
  check_in: IsoDate;
  check_out: IsoDate;
  currency?: Opt<string>;
  refundable_only?: Opt<boolean>;
  meal_plan?: Opt<MealPlan>;
}

export type RoomOffer = Open<{
  /** 24 hex characters; expires after about 30 minutes. */
  offer_id?: string;
  room?: string | null;
  room_name?: string | null;
  board?: string | null;
  meal_plan?: string | null;
  price?: Price | null;
  refundable?: boolean | null;
  free_cancellation_until?: string | null;
  cancellation?: Cancellation | null;
  payment?: Payment | null;
  availability?: Availability | null;
  freshness?: Freshness | null;
  booking_url?: string | null;
}>;

export type HotelOffers = Open<{
  hotel?: HotelRef | null;
  offers: RoomOffer[];
  available?: boolean;
  booking_url?: string | null;
  freshness?: Freshness | null;
  summary?: Open<{
    cheapest_total?: Money | null;
    cheapest_refundable_total?: Money | null;
  }> | null;
  offer_expires_at?: string | null;
}>;

// ---------------------------------------------------------------------------
// get_offer_policies (live)
// ---------------------------------------------------------------------------

export interface GetOfferPoliciesArgs {
  /** 24 hex characters from get_hotel_offers. */
  offer_id: string;
  currency?: Opt<string>;
}

/** The price confirmed by a live check of the offer. */
export type ConfirmedPrice = Open<{
  total_price_usd?: number | null;
  per_night_usd?: number | null;
  currency?: string | null;
  total_price?: number | null;
  per_night?: number | null;
}>;

/** One step of a cancellation fee schedule. */
export type PolicyPenalty = Open<{
  from?: string | null;
  to?: string | null;
  kind?: "fixed" | "percent" | "nights" | (string & {});
  fee_usd?: number | null;
  fee_percent?: number | null;
  fee_nights?: number | null;
  fee?: number | null;
  fee_currency?: string | null;
  fee_money?: Money | null;
}>;

export type OfferPolicies = Open<{
  offer_id?: string;
  hotel?: HotelRef | null;
  room?: string | null;
  board?: string | null;
  meal_plan?: string | null;
  check_in?: string | null;
  check_out?: string | null;
  nights?: number | null;
  confirmed_price?: ConfirmedPrice | null;
  price?: Price | null;
  price_changed_since_search?: boolean | null;
  currency?: string | null;
  free_cancellation?: boolean | null;
  free_cancellation_until?: string | null;
  cancellation_deadline?: string | null;
  cancellation?: Cancellation | null;
  penalties: PolicyPenalty[];
  restrictions?: string[];
  note?: string | null;
  payment?: Payment | null;
  booking_url?: string | null;
}>;

// ---------------------------------------------------------------------------
// get_price_calendar (live)
// ---------------------------------------------------------------------------

export interface GetPriceCalendarArgs {
  hotel_id?: Opt<string>;
  /** First night. */
  start_date: IsoDate;
  /** Last night, exclusive; default start_date plus 31 days. */
  end_date?: Opt<IsoDate>;
  adults?: Opt<number>;
  currency?: Opt<string>;
}

export type PriceCalendar = Open<{
  hotel?: HotelRef | null;
  start_date?: string | null;
  end_date?: string | null;
  currency?: string | null;
  /** Date to nightly amount; null when there is no price for that night. */
  nights: { [date: string]: number | null };
  nights_with_prices?: number | null;
  cheapest_night?: Open<{ date?: string; amount?: number | null }> | null;
  freshness?: Freshness | null;
  partial?: boolean;
}>;

// ---------------------------------------------------------------------------
// find_deals (live)
// ---------------------------------------------------------------------------

export interface FindDealsArgs extends Occupancy {
  destination: string;
  /** 1 to 7, default 2. */
  nights?: Opt<number>;
  currency?: Opt<string>;
}

export type Deal = Open<{
  check_in?: string;
  check_out?: string;
  hotel_id?: string;
  hotel?: string | null;
  stars?: number | null;
  board?: string | null;
  meal_plan?: string | null;
  free_cancellation_until?: string | null;
  price?: Price | null;
  booking_url?: string | null;
}>;

export type Deals = Open<{
  deals: Deal[];
  destination?: string | null;
  nights?: number | null;
  /** Check-in dates the server looked at. */
  windows_checked: string[];
  /** Check-in dates it could not check this time. */
  windows_skipped: string[];
  note?: string | null;
  currency?: string | null;
  partial?: boolean;
}>;

// ---------------------------------------------------------------------------
// plan_trips (live)
// ---------------------------------------------------------------------------

export interface PlanTripsArgs {
  /** Total budget, 50 to 100000. */
  budget: number;
  currency?: Opt<string>;
  /** 1 to 30, default 2. */
  travellers?: Opt<number>;
  /** 0 to 8, default 0. */
  children?: Opt<number>;
  child_ages?: Opt<number[]>;
  /** 0 to 8, default 0 (0 lets the planner split the group). */
  rooms?: Opt<number>;
  /** 1 to 30, default 3. */
  nights?: Opt<number>;
  when?: Opt<TripWhen>;
  /** 0, 3, 4 or 5; default 0. */
  min_stars?: Opt<0 | 3 | 4 | 5 | (number & {})>;
  flex_nights?: Opt<boolean>;
  board?: Opt<TripBoard>;
  refundable_only?: Opt<boolean>;
  vibes?: Opt<string[]>;
  /** At most 5. */
  destinations?: Opt<string[]>;
  /** -90 to 90. */
  near_lat?: Opt<number>;
  /** -180 to 180. */
  near_lng?: Opt<number>;
  /** 25, 50, 150, 300 or 500; default 150. */
  radius_km?: Opt<25 | 50 | 150 | 300 | 500 | (number & {})>;
  /** At most 60 characters. */
  near_label?: Opt<string>;
  free_text?: Opt<string>;
}

export type TripOffer = Open<{
  hotel_id?: string;
  name?: string;
  city?: string | null;
  country?: string | null;
  check_in?: string;
  check_out?: string;
  total_price?: number | null;
  per_night?: number | null;
  price?: Price | null;
  leftover?: number | null;
  currency?: string | null;
  over_budget?: boolean;
  why?: string | null;
  photo_url?: string | null;
  booking_url?: string | null;
}>;

export type TripPlan = Open<{
  budget?: Money | number | null;
  offers: TripOffer[];
  planner_url?: string | null;
  min_price_found?: number | null;
  relaxed?: boolean;
}>;

// ---------------------------------------------------------------------------
// get_trip_ideas (catalogue)
// ---------------------------------------------------------------------------

export interface GetTripIdeasArgs {
  /** Leave it out to list the themes. */
  theme?: Opt<TripTheme>;
}

export type TripIdea = Open<{
  city?: string;
  why?: string | null;
  hotels_on_obo?: number | null;
  search_url?: string | null;
  destination_id?: string | null;
}>;

export type TripIdeas = Open<{
  theme?: string | null;
  ideas: TripIdea[];
  available_themes: string[];
}>;

// ---------------------------------------------------------------------------
// list_brand_hotels (catalogue)
// ---------------------------------------------------------------------------

export interface ListBrandHotelsArgs {
  brand: string;
  /** ISO 3166 alpha-2 or the English name. */
  country?: Opt<string>;
  region?: Opt<BrandRegionName>;
  currency?: Opt<string>;
}

export type BrandInfo = Open<{
  name?: string;
  slug?: string | null;
  family?: string | null;
  hotels_on_obo?: number | null;
  /** How many countries the brand has hotels in. */
  countries?: number | null;
  has_worldwide_page?: boolean;
  worldwide_page_url?: string | null;
  index_url?: string | null;
}>;

export type BrandRegion = Open<{
  region?: string;
  label?: string | null;
  hotels?: number | null;
  countries?: number | null;
  from_price?: Money | null;
}>;

export type BrandCountry = Open<{
  code?: string;
  name?: string | null;
  region?: string | null;
  hotels?: number | null;
  from_price?: Money | null;
  cities?: unknown[];
  url?: string | null;
}>;

export type BrandHotels = Open<{
  brand?: BrandInfo | null;
  threshold?: string | null;
  from_price?: Money | null;
  regions: BrandRegion[];
  countries: BrandCountry[];
  hotels: Array<Open<{ url?: string; price?: Money | null }>>;
  url?: string | null;
  currency?: string | null;
}>;

// ---------------------------------------------------------------------------
// compare_hotels (live)
// ---------------------------------------------------------------------------

export interface CompareHotelsArgs extends Occupancy {
  /** 2 to 4 hotel ids. */
  hotel_ids: string[];
  check_in: IsoDate;
  check_out: IsoDate;
  currency?: Opt<string>;
  refundable_only?: Opt<boolean>;
  meal_plan?: Opt<MealPlan>;
  latitude?: Opt<number>;
  longitude?: Opt<number>;
  point_label?: Opt<string>;
}

export type ComparisonRow = Open<{
  hotel_id?: string;
  available?: boolean;
  total?: Money | null;
  nightly?: Money | null;
  total_usd?: number | null;
  cheapest_refundable_total?: Money | null;
  cheapest_offer_id?: string | null;
  booking_url?: string | null;
  freshness?: Freshness | null;
}>;

export type HotelComparison = Open<{
  comparison: ComparisonRow[];
  winners?: { [key: string]: string | null } | null;
  shared_amenities: string[];
}>;

// ---------------------------------------------------------------------------
// search_flexible_dates (live)
// ---------------------------------------------------------------------------

export interface SearchFlexibleDatesArgs extends Occupancy {
  earliest_check_in: IsoDate;
  latest_check_out: IsoDate;
  /** Hotel mode. Give hotel_id or hotel_token (the same value), or a destination. */
  hotel_id?: Opt<string>;
  /** Alias of hotel_id. */
  hotel_token?: Opt<string>;
  destination?: Opt<string>;
  destination_id?: Opt<string>;
  /** 1 to 14, default 2. */
  nights?: Opt<number>;
  currency?: Opt<string>;
  max_total_price?: Opt<number>;
  weekends_only?: Opt<boolean>;
  /** 0 to 5. */
  min_stars?: Opt<number>;
  /** 0 to 10. */
  guest_rating_min?: Opt<number>;
}

export type FlexibleDateResult = Open<{
  check_in?: string;
  check_out?: string;
  nights?: number | null;
  price?: Price | null;
  savings_vs_median?: number | null;
  hotel?: HotelRef | null;
  search_url?: string | null;
  booking_url?: string | null;
  freshness?: Freshness | null;
}>;

export type FlexibleDates = Open<{
  mode?: string | null;
  results: FlexibleDateResult[];
  median_total?: number | null;
  freshness?: Freshness | null;
  partial?: boolean;
}>;

// ---------------------------------------------------------------------------
// find_cheapest_weekends (catalogue)
// ---------------------------------------------------------------------------

export interface FindCheapestWeekendsArgs {
  destination?: Opt<string>;
  destination_id?: Opt<string>;
  /** 1 to 26, default 12. */
  weeks?: Opt<number>;
  currency?: Opt<string>;
}

/** Indicative: from tracked prices. Confirm with a live search. */
export type Weekend = Open<{
  check_in?: string;
  check_out?: string;
  label?: string | null;
  price?: Price | null;
  saving_pct?: number | null;
  search_url?: string | null;
}>;

export type Weekends = Open<{
  destination?: string | null;
  country?: string | null;
  tracked?: boolean;
  weeks?: number | null;
  currency?: string | null;
  note?: string | null;
  weekends: Weekend[];
}>;

// ---------------------------------------------------------------------------
// get_booking_link (catalogue)
// ---------------------------------------------------------------------------

export interface GetBookingLinkArgs extends Occupancy {
  offer_id?: Opt<string>;
  /** Give hotel_id or hotel_token (the same value). */
  hotel_id?: Opt<string>;
  /** Alias of hotel_id. */
  hotel_token?: Opt<string>;
  destination?: Opt<string>;
  destination_id?: Opt<string>;
  check_in?: Opt<IsoDate>;
  check_out?: Opt<IsoDate>;
  currency?: Opt<string>;
  /**
   * At most 40 characters of a to z, 0 to 9, `_`, `.` and `-`. Left out
   * (undefined): the client's `sourceContext` is sent. `null`: none is sent.
   */
  source_context?: string | null;
}

export type BookingLinkDetail = Open<{
  url?: string | null;
  expires_at?: string | null;
  revalidate?: boolean;
  room_name?: string | null;
  note?: string | null;
}>;

export type BookingLink = Open<{
  /** Pass it on exactly as received. */
  url?: string | null;
  expires_at?: string | null;
  revalidate?: boolean;
  link?: BookingLinkDetail | null;
  hotel?: HotelRef | null;
  offer?: Open<{ offer_id?: string }> | null;
  destination?: JsonObject | string | null;
  stay?: JsonObject | null;
}>;

// ---------------------------------------------------------------------------
// Tool maps
// ---------------------------------------------------------------------------

/** Arguments of each tool, by name. */
export interface ToolArgsMap {
  search_destinations: SearchDestinationsArgs;
  search_hotels: SearchHotelsArgs;
  get_hotel_details: GetHotelDetailsArgs;
  get_hotel_offers: GetHotelOffersArgs;
  get_offer_policies: GetOfferPoliciesArgs;
  get_price_calendar: GetPriceCalendarArgs;
  find_deals: FindDealsArgs;
  plan_trips: PlanTripsArgs;
  get_trip_ideas: GetTripIdeasArgs;
  list_brand_hotels: ListBrandHotelsArgs;
  compare_hotels: CompareHotelsArgs;
  search_flexible_dates: SearchFlexibleDatesArgs;
  find_cheapest_weekends: FindCheapestWeekendsArgs;
  get_booking_link: GetBookingLinkArgs;
}

/** Structured result of each tool, by name. */
export interface ToolResultMap {
  search_destinations: DestinationSearch;
  search_hotels: HotelSearch;
  get_hotel_details: HotelDetails;
  get_hotel_offers: HotelOffers;
  get_offer_policies: OfferPolicies;
  get_price_calendar: PriceCalendar;
  find_deals: Deals;
  plan_trips: TripPlan;
  get_trip_ideas: TripIdeas;
  list_brand_hotels: BrandHotels;
  compare_hotels: HotelComparison;
  search_flexible_dates: FlexibleDates;
  find_cheapest_weekends: Weekends;
  get_booking_link: BookingLink;
}

/** The name of one of the 14 tools. */
export type ToolName = keyof ToolArgsMap;

/** What `callTool()` returns. */
export interface ToolResult<T = JsonObject> {
  name: string;
  /** `result.structuredContent`, or the JSON in the text content when that is missing. */
  structured: T;
  /** The text content parts joined by newlines. */
  text: string;
  /** `result._meta.correlation_id`, useful when you report a problem. */
  correlationId: string | null;
  /** The whole JSON-RPC `result` object. */
  raw: JsonObject;
}

/** A tool as `tools/list` describes it. */
export type ServerTool = Open<{
  name: string;
  description?: string;
  inputSchema?: JsonObject;
}>;

/** What `initialize()` returns. */
export type InitializeResult = Open<{
  protocolVersion?: string;
  serverInfo?: Open<{ name?: string; version?: string }>;
  instructions?: string;
  capabilities?: JsonObject;
}>;

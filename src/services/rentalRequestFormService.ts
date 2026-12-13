import type { EquipmentItem } from "../types/equipment";
import {
  getBookableEquipment,
  getEquipmentDailyRate,
} from "../data/equipmentSelectors";
import { rentalRequestItemsToDrafts } from "../domain/adapters/rentalRequestDraftAdapters";
import type { DomainValidationIssue } from "../domain/errors/DomainValidationError";
import type { RentalRequestItem } from "../domain/models/rentalRequestItem";
import type {
  RentalRequestItemDraft,
  RentalRequestSubmission,
} from "../domain/models/rentalRequestWorkflow";
import { publishedPrice, publishedSubtotal } from "../domain/pricing/publishedRates";
import { bookingInputTime, mountainBookingDateTimeToIso } from "../utils/bookingDateTime";
import type { RentalPrices } from "../hooks/useRentalPrices";
import { validateRentalRequestSubmission } from "../domain/validators/rentalRequestWorkflowValidators";

export interface RentalRequestItemPricingViewModel {
  lineTotal: number;
  basis: string;
}

export interface RentalRequestPricingViewModel {
  subtotal: number;
}

interface RentalRequestItemDates {
  startDate: string;
  endDate: string;
}

const equipmentOptions = getBookableEquipment();

const createClientId = (): string =>
  typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `item-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const getRentalRequestEquipmentOptions = () => equipmentOptions;

export const createRentalRequestDraftItem = (
  equipmentId = "",
  dates?: RentalRequestItemDates
): RentalRequestItemDraft => {
  const equipment = equipmentOptions.find((item) => item.id === equipmentId);

  return {
    clientId: createClientId(),
    equipmentId: equipment?.id ?? "",
    equipmentName: equipment?.name ?? "",
    startDate: dates?.startDate ?? "",
    endDate: dates?.endDate ?? "",
    quantity: 1,
    dailyRate: equipment ? getEquipmentDailyRate(equipment) : 0,
    serialNumber: null,
    notes: "",
  };
};

export const addRentalRequestDraftItem = (
  items: readonly RentalRequestItemDraft[]
): RentalRequestItemDraft[] => {
  const previousItem = items.at(-1);
  const dates = previousItem
    ? { startDate: previousItem.startDate, endDate: previousItem.endDate }
    : undefined;

  return [...items, createRentalRequestDraftItem("", dates)];
};

export const selectRentalRequestDraftEquipment = (
  item: RentalRequestItemDraft,
  equipmentId: string,
  availableEquipment: readonly EquipmentItem[] = equipmentOptions
): RentalRequestItemDraft => {
  const equipment = availableEquipment.find((option) => option.id === equipmentId);

  return {
    ...item,
    equipmentId: equipment?.id ?? "",
    equipmentName: equipment?.name ?? "",
    dailyRate: equipment ? getEquipmentDailyRate(equipment) : 0,
    serialNumber: null,
  };
};

export const withCurrentRates = (items: readonly RentalRequestItemDraft[], rows: RentalPrices[]) =>
  items.map(item => {
    const row = rows.find(price => price.equipment_id === item.equipmentId);
    return { ...item, dailyRate: row?.daily_rate ?? 0, rates: row?.rates ?? [] };
  });

export const withBookingInstants = (item: RentalRequestItemDraft): RentalRequestItemDraft => ({
  ...item,
  startDate: mountainBookingDateTimeToIso(item.startDate) ?? "",
  endDate: mountainBookingDateTimeToIso(item.endDate) ?? "",
});

export const prepareRentalRequestItemPricing = (
  item: RentalRequestItemDraft
): RentalRequestItemPricingViewModel | null => {
  const schedule = withBookingInstants(item);
  const price = publishedPrice(schedule);
  return price && { lineTotal: price.total, basis: price.basis };
};

export const prepareRentalRequestPricing = (
  items: readonly RentalRequestItemDraft[]
): RentalRequestPricingViewModel | null => {
  const subtotal = publishedSubtotal(items.map(withBookingInstants));
  return subtotal === null ? null : { subtotal };
};

export const validateRentalRequestFormSubmission = (
  submission: RentalRequestSubmission
): DomainValidationIssue[] => validateRentalRequestSubmission(submission);

export const prepareRentalRequestDraftsForEditing = (
  items: readonly RentalRequestItem[]
): RentalRequestItemDraft[] => rentalRequestItemsToDrafts(items).map(item => ({
  ...item, startDate: bookingInputTime(item.startDate), endDate: bookingInputTime(item.endDate),
}));

export const isRentalRequestStatusEditable = (status: string): boolean =>
  status === "new";

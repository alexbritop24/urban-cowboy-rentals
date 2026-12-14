import { hasT550Mismatch, needsLeaseReview } from "../domain/pricing/leaseReview";
import { downloadPdfBlob } from "./generateInvoicePdf";
import { pdf } from "@react-pdf/renderer";

import AgreementPdfDocument from "../components/agreement/pdf/AgreementPdfDocument";
import type { RentalAgreement } from "../types/agreement";

export async function createAgreementPdfBlob(agreement: RentalAgreement) {
  if (agreement.snapshot_availability.status !== "verified") {
    throw new Error(
      "An immutable Agreement snapshot is unavailable. PDF generation is disabled.",
    );
  }

  if (
    (!agreement.locked_at && hasT550Mismatch(agreement.items, agreement.clause_snapshot)) ||
    (!agreement.acceptance_acknowledged && needsLeaseReview(agreement.items, agreement.clause_snapshot))
  ) {
    throw new Error("Resolve the equipment and lease review before printing.");
  }
  return pdf(<AgreementPdfDocument agreement={agreement} />).toBlob();
}

export async function generateAgreementPdf(agreement: RentalAgreement) {
  const blob = await createAgreementPdfBlob(agreement);
  const number = agreement.agreement_number.replace(/[^A-Za-z0-9_-]+/g, "-");
  downloadPdfBlob(blob, (number || "agreement") + ".pdf");
}

import { hasT550Mismatch, needsLeaseReview } from "../domain/pricing/leaseReview";
import ApprovedAgreementTerms from "../components/agreement/ApprovedAgreementTerms";
import { hasApprovedDocument } from "../utils/approvedAgreementDocument";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import AgreementHeader from "../components/agreement/AgreementHeader";
import AgreementDocumentActions from "../components/agreement/AgreementDocumentActions";
import AgreementEvidenceSummary from "../components/agreement/AgreementEvidenceSummary";
import CustomerSection from "../components/agreement/CustomerSection";
import EquipmentSection from "../components/agreement/EquipmentSection";
import LegalClauses from "../components/agreement/LegalClauses";
import PricingSummary from "../components/agreement/PricingSummary";
import SignatureSection from "../components/agreement/SignatureSection";
import RentalDocumentWorkflowSection from "../components/documents/RentalDocumentWorkflowSection";
import DocumentBrandFooter from "../components/document/DocumentBrandFooter";
import DocumentPrintBoundary from "../components/document/DocumentPrintBoundary";
import MainLayout from "../components/layout/MainLayout";
import SEO from "../components/seo/SEO";
import PageTransition from "../components/ui/PageTransition";
import {
  finalizeRentalAgreement,
  getRentalAgreementById,
  recordRentalAgreementAcceptance,
  updateRentalAgreementFinancialField,
  type EditableAgreementFinancialField,
} from "../services/agreementService";
import { createInvoiceFromAgreement } from "../services/invoiceService";
import type { RentalDocumentWorkflowState } from "../domain/models/rentalDocument";
import type { RentalAgreement } from "../types/agreement";
import { getAgreementPrintReadiness } from "../utils/documentPresentation";

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

export default function AgreementPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [agreement, setAgreement] = useState<RentalAgreement | null>(null);
  const [documentState, setDocumentState] =
    useState<RentalDocumentWorkflowState | null>(null);
  const [signerName, setSignerName] = useState("");
  const [signerTitle, setSignerTitle] = useState("");
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [cardAuthorizationAcknowledged, setCardAuthorizationAcknowledged] =
    useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingAcceptance, setIsSavingAcceptance] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [isCreatingInvoice, setIsCreatingInvoice] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  const applyAgreement = (nextAgreement: RentalAgreement) => {
    setAgreement(nextAgreement);
    setSignerName(nextAgreement.authorized_signer_name || nextAgreement.customer_name);
    setSignerTitle(nextAgreement.authorized_signer_title || "");
    setAgreementAccepted(nextAgreement.acceptance_acknowledged);
    setCardAuthorizationAcknowledged(
      nextAgreement.credit_card_authorization_acknowledged
    );
  };

  useEffect(() => {
    const loadAgreement = async () => {
      if (!id) {
        setLoading(false);
        return;
      }

      try {
        const loadedAgreement = await getRentalAgreementById(id);
        if (!loadedAgreement) {
          setAgreement(null);
          return;
        }

        applyAgreement(loadedAgreement);

      } catch (error) {
        console.error("LOAD AGREEMENT ERROR:", error);
        setAgreement(null);
        setNotice(errorMessage(error, "Could not load the Agreement."));
      } finally {
        setLoading(false);
      }
    };

    void loadAgreement();
  }, [id]);

  const updateFinancialField = async (
    field: EditableAgreementFinancialField,
    value: number
  ) => {
    if (!agreement) return;

    setIsSaving(true);
    setNotice("");
    try {
      const updated = await updateRentalAgreementFinancialField(
        agreement,
        field,
        value
      );
      applyAgreement(updated);
      setNotice("Agreement saved.");
    } catch (error) {
      console.error("UPDATE AGREEMENT ERROR:", error);
      setNotice(errorMessage(error, "Could not save the Agreement."));
    } finally {
      setIsSaving(false);
    }
  };

  const serialHold = agreement && !agreement.locked_at &&
    hasT550Mismatch(agreement.items, agreement.clause_snapshot);
  const leaseHold = serialHold || (agreement && !agreement.acceptance_acknowledged &&
    needsLeaseReview(agreement.items, agreement.clause_snapshot));
  const holdMessage = serialHold
    ? "Hold the T550. Check the serial number on the machine and get a matching Exhibit A before signing."
    : "Pause before signing. This lease lists different rates or deposit information for this equipment. Check Exhibit C and obtain an approved, consistent lease before proceeding.";

  const handleRecordAcceptance = async () => {
    if (!agreement || leaseHold) return;

    setIsSavingAcceptance(true);
    setNotice("");
    try {
      const updated = await recordRentalAgreementAcceptance({
        agreementId: agreement.id,
        signerLegalName: signerName,
        signerTitle: signerTitle || null,
        agreementAccepted,
        creditCardAuthorizationAcknowledged: cardAuthorizationAcknowledged,
      });
      applyAgreement(updated);
      setNotice("Agreement acceptance evidence recorded.");
    } catch (error) {
      console.error("RECORD AGREEMENT ACCEPTANCE ERROR:", error);
      setNotice(errorMessage(error, "Could not record Agreement acceptance."));
    } finally {
      setIsSavingAcceptance(false);
    }
  };

  const handleFinalizeAgreement = async () => {
    if (!agreement || leaseHold) return;

    const confirmed = window.confirm(
      "Finalize this Agreement? Its pricing, acceptance evidence, and legal snapshot will be locked."
    );
    if (!confirmed) return;

    setIsFinalizing(true);
    setNotice("");
    try {
      const finalized = await finalizeRentalAgreement(agreement.id);
      applyAgreement(finalized);
      setNotice("Agreement finalized and locked.");
    } catch (error) {
      console.error("FINALIZE AGREEMENT ERROR:", error);
      setNotice(errorMessage(error, "Could not finalize the Agreement."));
    } finally {
      setIsFinalizing(false);
    }
  };

  const handleCreateInvoice = async () => {
    if (!agreement) return;
    if (!agreement.locked_at) {
      setNotice("Finalize the Agreement before creating an invoice.");
      return;
    }

    setIsCreatingInvoice(true);
    setNotice("");
    try {
      const invoice = await createInvoiceFromAgreement(agreement.id);
      navigate(`/invoice/${invoice.id}`);
    } catch (error) {
      console.error("CREATE OR OPEN INVOICE ERROR:", error);
      setNotice(errorMessage(error, "Could not create or open the invoice."));
    } finally {
      setIsCreatingInvoice(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!agreement || leaseHold) return;

    setIsGeneratingPdf(true);
    setNotice("");
    try {
      const { generateAgreementPdf } = await import(
        "../utils/generateAgreementPdf"
      );
      await generateAgreementPdf(agreement);
    } catch (error) {
      console.error("GENERATE AGREEMENT PDF ERROR:", error);
      setNotice(errorMessage(error, "Could not generate the Agreement PDF."));
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen bg-[#070604] p-10 text-[#fff7ed]">Loading agreement...</div>;
  }

  if (!agreement) {
    return <div className="min-h-screen bg-[#070604] p-10 text-red-400">Agreement not found.</div>;
  }

  const isFinalized = Boolean(agreement.locked_at);
  const isAccepted = agreement.signature_status !== "pending";
  const hasVerifiedSnapshot = agreement.snapshot_availability.status === "verified";
  const printReadiness = leaseHold ? { enabled: false as const, message: holdMessage } : getAgreementPrintReadiness(
    agreement.snapshot_availability
  );
  const currentDriverLicense = documentState?.documents.find(
    (document) => document.documentType === "driver_license" && document.isCurrent
  );
  const hasCurrentDriverLicense = Boolean(currentDriverLicense);
  const hasCurrentInsurance = documentState?.documents.some(
    (document) => document.documentType === "insurance" && document.isCurrent
  ) ?? false;
  const currentInsuranceStatus =
    documentState?.insuranceVerificationStatus ?? agreement.insurance_verification_status;
  const currentDriverLicenseStatus =
    documentState?.driverLicenseVerificationStatus ?? "pending";
  const hasCurrentUtahDriverLicenseVerification = Boolean(
    currentDriverLicense &&
      currentDriverLicenseStatus === "verified" &&
      documentState?.driverLicenseIssuingState === "UT" &&
      documentState.driverLicenseReviewedDocumentId === currentDriverLicense.id
  );
  const documentPrerequisitesSatisfied =
    hasCurrentDriverLicense &&
    hasCurrentUtahDriverLicenseVerification &&
    hasCurrentInsurance &&
    currentInsuranceStatus === "verified";

  return (
    <PageTransition>
      <SEO
        title={`${agreement.agreement_number} | Urban Cowboy Rentals`}
        description="Review and manage the Urban Cowboy Rentals equipment rental agreement."
      />
      <MainLayout>
        <DocumentPrintBoundary
          className="document-route mx-auto max-w-6xl px-4 py-20 sm:px-6"
          documentType="Agreement"
          readiness={printReadiness}
        >
          <button
            type="button"
            onClick={() => navigate(`/admin?request=${encodeURIComponent(agreement.rental_request_id)}`)}
            className="document-no-print mb-8 rounded-xl border border-yellow-500/30 px-5 py-3 font-bold text-[#fff7ed] transition hover:border-yellow-500/60 hover:bg-yellow-500/10"
          >
            ← Back to rental request
          </button>
          <Link className="document-no-print ml-4 inline-block py-3 text-amber-300 underline" to="/admin?view=agreements">All agreements</Link>

          <section className="document-no-print mb-8 rounded-3xl border border-yellow-500/10 bg-[#15110d] p-6">
            <p className="text-xs font-black uppercase tracking-[0.2em] text-[#f4b000]">
              Agreement Preconditions
            </p>
            <div className="mt-6 grid gap-4 text-sm text-[#d8cfc4] sm:grid-cols-2 lg:grid-cols-3">
              <StatusRow label="Driver license" value={hasCurrentDriverLicense ? "uploaded" : "missing"} />
              <StatusRow
                label="Utah license verification"
                value={hasCurrentUtahDriverLicenseVerification ? "verified" : currentDriverLicenseStatus}
              />
              <StatusRow label="Insurance document" value={hasCurrentInsurance ? "uploaded" : "missing"} />
              <StatusRow label="Insurance verification" value={currentInsuranceStatus} />
              <StatusRow label="Availability confirmation" value={agreement.availability_confirmation_status} />
              <StatusRow label="Signature evidence" value={agreement.signature_status} />
              <StatusRow label="Card authorization" value={agreement.credit_card_authorization_acknowledged ? "acknowledged" : "pending"} />
            </div>
          </section>

          <div className="document-no-print mb-8">
            <RentalDocumentWorkflowSection
              rentalRequestId={agreement.rental_request_id}
              locked={isFinalized}
              onStateChange={setDocumentState}
            />
          </div>

          <article className="document-page border border-[#d8d0c6] bg-[#fffdf8] p-5 text-[#211d18] shadow-2xl shadow-black/30 sm:p-10">
            <div className="space-y-8">
              <AgreementHeader agreement={agreement} />

              <div>
                <CustomerSection agreement={agreement} />
                <EquipmentSection agreement={agreement} />
              </div>

              <PricingSummary
                agreement={agreement}
                isSaving={isSaving}
                notice={notice}
                isLocked={isFinalized || isAccepted}
                updateFinancialField={updateFinancialField}
              />

              {hasApprovedDocument(agreement.clause_snapshot)
                ? <ApprovedAgreementTerms agreement={agreement} />
                : <LegalClauses clauses={agreement.clause_snapshot} />}

              {!hasVerifiedSnapshot && (
                <section className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm leading-7 text-amber-100">
                  <p className="font-black uppercase tracking-[0.12em]">
                    Immutable snapshot unavailable
                  </p>
                  <p className="mt-2">
                    {agreement.snapshot_availability.status === "missing"
                      ? agreement.snapshot_availability.reason
                      : ""} PDF generation, browser printing, and acceptance are
                    disabled so current legal terms are never substituted into
                    this historical Agreement.
                  </p>
                </section>
              )}

              {leaseHold ? <p role="alert" className="rounded-lg bg-amber-100 p-5 font-bold text-amber-950">{holdMessage}</p> :
              <SignatureSection
                agreement={agreement}
                signerName={signerName}
                signerTitle={signerTitle}
                agreementAccepted={agreementAccepted}
                cardAuthorizationAcknowledged={cardAuthorizationAcknowledged}
                isSaving={isSavingAcceptance}
                onSignerNameChange={setSignerName}
                onSignerTitleChange={setSignerTitle}
                onAgreementAcceptedChange={setAgreementAccepted}
                onCardAuthorizationChange={setCardAuthorizationAcknowledged}
                onSave={handleRecordAcceptance}
              />}

              <AgreementEvidenceSummary agreement={agreement} />

              <DocumentBrandFooter
                documentType="Agreement"
                documentNumber={agreement.agreement_number}
              />
            </div>
          </article>

          <div className="mt-8">
            {!leaseHold && <AgreementDocumentActions
              agreement={agreement}
              documentPrerequisitesSatisfied={documentPrerequisitesSatisfied}
              isCreatingInvoice={isCreatingInvoice}
              isFinalizing={isFinalizing}
              isGeneratingPdf={isGeneratingPdf}
              isSaving={isSaving}
              isSavingAcceptance={isSavingAcceptance}
              notice={notice}
              onCreateInvoice={handleCreateInvoice}
              onDownloadPdf={handleDownloadPdf}
              onFinalize={handleFinalizeAgreement}
              onPrint={() => window.print()}
            />}
          </div>
        </DocumentPrintBoundary>
      </MainLayout>
    </PageTransition>
  );
}

const StatusRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-center justify-between gap-4 rounded-2xl border border-yellow-500/10 bg-black/30 px-4 py-3">
    <span>{label}</span>
    <strong className="uppercase tracking-[0.08em] text-[#fff7ed]">{value.replaceAll("_", " ")}</strong>
  </div>
);

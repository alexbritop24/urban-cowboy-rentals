import DeskReadiness from "../components/admin/DeskReadiness";
import { bookingAlertLabel, type BookingAlert } from "../utils/bookingAlerts";
import type { QuoteLine } from "../utils/quoteLines";
import { Search, SlidersHorizontal, RefreshCw } from "lucide-react";
import { OperatorTools, RentalGuide } from "../components/admin/OperatorTools";
import type { RentalApprovalChecklist as Checklist } from "../domain/models/rentalApproval";
import RequestContact from "../components/admin/RequestContact";
import { needsContact, needsRecordReview, type Contact } from "../utils/requestContact";
import PaymentLinkEditor from "../components/admin/PaymentLinkEditor";
import { nextRentalStates } from "../domain/services/rentalTransitions";
import EquipmentPricing from "../components/admin/EquipmentPricing";
import DocumentWorkspace from "../components/admin/DocumentWorkspace";
import CustomerDirectory from "../components/admin/CustomerDirectory";
import { operationalDashboardRecords } from "../utils/dashboardRecords";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import AutomationLogs from "../components/admin/AutomationLogs";
import AdminRentalRequestItemsEditor from "../components/admin/AdminRentalRequestItemsEditor";
import RentalQuoteDraft from "../components/admin/RentalQuoteDraft";
import RentalRequestQueue from "../components/admin/RentalRequestQueue";
import { RentalRequestForm } from "../components/forms/BookingForm";
import RentalApprovalChecklist from "../components/approval/RentalApprovalChecklist";
import RentalDocumentWorkflowSection from "../components/documents/RentalDocumentWorkflowSection";
import { rentalDateRangesOverlapInclusive } from "../domain/availability/rentalAvailability";
import { DeskNavigation, DeskOverview } from "../components/admin/RentalDesk";
import { schedule } from "../utils/rentalDesk";
import SEO from "../components/seo/SEO";
import { supabase } from "../lib/supabase";
import { createRentalAgreement } from "../services/agreementService";
import { applicationFeatureFlags } from "../config/featureFlags";
import { formatDocumentDate } from "../utils/documentPresentation";
import { getCurrentStaffAuthorization } from "../services/authorizationService";
import {
  createAdminRequestLoader,
  type AdminRequestLoader,
} from "../services/adminRequestLoader";

interface RentalRequest {
  booking_alerts?: BookingAlert | null;
  rental_request_items?: QuoteLine[];
  is_test_data?: boolean;
  customer_id?: string | null;
  customer_user_id?: string | null;
  id: string;
  created_at: string;
  full_name: string;
  customer_type?: "individual" | "business";
  business_name?: string | null;
  phone: string;
  email: string;
  equipment_requested: string;
  rental_start_date: string;
  rental_end_date: string;
  pickup_date: string | null;
  return_date: string | null;
  rental_duration: string;
  fulfillment_type: string;
  project_type: string;
  notes: string;
  agreement_accepted: boolean;
  status: string;
  source: string;
  contact?: Contact | null;
  assigned_to: string | null;
  internal_notes: string | null;
  priority: string | null;
  quote_amount: number | null;
  pricing_basis: string | null;
  deposit_status: string | null;
  payment_status: string | null;
  delivery_status: string | null;
  availability_status: string | null;
  availability_notes: string | null;
  payment_link: string | null;
  insurance_verification_status: string | null;
  driver_license_verification_status: string | null;
  approval_status: string;
}

const statusOptions = [
  "new",
  "quote_sent",
  "deposit_pending",
  "confirmed",
  "preparing_equipment",
  "scheduled_delivery",
  "active_rental",
  "pickup_scheduled",
  "return_due",
  "returned",
  "inspection",
  "completed",
  "cancelled",
];

const priorityOptions = ["low", "normal", "high", "urgent"];

const paymentStatusOptions = [
  "unpaid",
  "payment_link_sent",
  "partial",
  "paid",
  "refunded",
];

const deliveryStatusOptions = [
  "not_scheduled",
  "pickup",
  "delivery_needed",
  "scheduled",
  "out_for_delivery",
  "delivered",
  "return_pickup_needed",
  "returned",
];

const queueControlClass = "min-w-0 rounded-lg border border-[#514337] bg-[#1c1915] px-3 py-2.5 text-sm text-[#fff7ed] [color-scheme:dark] placeholder:text-[#bfb0a1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4b000]";

const formatLabel = (value: string) => value.replaceAll("_", " ");

type RequestLoadState = "loading" | "ready" | "error";

const requestLoadErrorMessage =
  "Rental requests could not be loaded. Please try again.";

const AdminDashboardPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedId = searchParams.get("request");
  const isCreating = requestedId === "new";
  const tab = searchParams.get("view");
  const view = requestedId ? null : tab === "pricing" ? "settings" : tab;
  const workspaceHeading = useRef<HTMLDivElement>(null);
  const previousScreen = useRef(requestedId ?? view);

  useEffect(() => {
    const screen = requestedId ?? view;
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    workspaceHeading.current?.focus();
  }, [requestedId, view]);

  const [guide,setGuide]=useState<Checklist|null>(null);
  const [requests, setRequests] = useState<RentalRequest[]>([]);
  const [requestLoadState, setRequestLoadState] =
    useState<RequestLoadState>("loading");
  const [requestLoadError, setRequestLoadError] = useState("");
  const [isRefreshingRequests, setIsRefreshingRequests] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [adminNotice, setAdminNotice] = useState("");
  const [agreementAction, setAgreementAction] = useState<{ id: string; error: string } | null>(null);
  const [agreementBusyId, setAgreementBusyId] = useState<string | null>(null);

  const lifecycle = useRef({ isMounted: true });
  const pendingAlertIds = useRef<string[]>([]);
  useEffect(() => {
    pendingAlertIds.current = requests.filter(row => row.booking_alerts &&
      !["accepted","suppressed"].includes(row.booking_alerts.state) && needsContact(row)).map(row => row.id);
  }, [requests]);
  const requestLoaderRef = useRef<AdminRequestLoader | null>(null);

  useEffect(() => {
  if (!adminNotice) return;

  const timer = setTimeout(() => {
    setAdminNotice("");
  }, 4000);

   return () => clearTimeout(timer);
    }, [adminNotice]);

  const [listWarning,setListWarning] = useState("");
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(Date.now);
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState("recent");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");

  const extraFilters = [statusFilter,paymentFilter,priorityFilter].filter(value=>value!=="all").length;
  const noteSaveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );

  const fetchRequests = () => {
    return requestLoaderRef.current?.load() ?? Promise.resolve();
  };

  useEffect(() => {
  lifecycle.current.isMounted = true;
  const mountedLifecycle = lifecycle.current;
  let isActive = true;

  if (!requestLoaderRef.current) {
    requestLoaderRef.current = createAdminRequestLoader<RentalRequest[]>(
      async () => {
        const { data, error, count } = await supabase
          .from("rental_requests")
          .select("*,contact:rental_contact_confirmations(method,created_at),booking_alerts(event_id,state,updated_at,http_status,attempts),rental_request_items(display_order,equipment_name,quantity,start_date,end_date,published_total)", {count:"exact"})
          .order("created_at", { ascending: false });

        if (error) {
          // A missing relationship during a rollout must never hide the queue.
          const fallback = await supabase.from("rental_requests").select("*").order("created_at", { ascending: false });
          if (fallback.error) throw fallback.error;
          setListWarning("Item and alert history unavailable. Check Sent mail before following up. Totals cover loaded records only.");
          return fallback.data || [];
        }
        setListWarning(count !== null && count > (data?.length ?? 0) ? "Some records were omitted. Schedule and counts cover only loaded rentals." : "");
        return data || [];
      },
      {
        onInitialLoading: () => {
          if (!lifecycle.current.isMounted) return;
          setRequestLoadState("loading");
          setRequestLoadError("");
        },
        onRefreshing: () => {
          if (!lifecycle.current.isMounted) return;
          setIsRefreshingRequests(true);
          setRequestLoadError("");
        },
        onSuccess: (data) => {
          if (!lifecycle.current.isMounted) return;
          setRequests(data);
          setRequestLoadState("ready");
          setRequestLoadError("");
          setIsRefreshingRequests(false);
        },
        onFailure: (error, isInitialLoad) => {
          console.error("FETCH RENTAL REQUESTS ERROR:", error);
          if (!lifecycle.current.isMounted) return;
          setRequestLoadState(isInitialLoad ? "error" : "ready");
          setRequestLoadError(requestLoadErrorMessage);
          setIsRefreshingRequests(false);
        },
      }
    );
  }

  const initializeAdmin = async () => {
    try {
      const authorization = await getCurrentStaffAuthorization();
      if (!authorization.authorized) {
        navigate("/admin-login");
        return null;
      }
    } catch (error) {
      console.error("ADMIN AUTHORIZATION ERROR:", error);
      navigate("/admin-login");
      return null;
    }

    if (!isActive) return null;

    void fetchRequests();

    const channel = supabase
      .channel("rental-requests-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rental_requests",
        },
        () => {
          fetchRequests();
        }
      )
      .subscribe();

    return channel;
  };

  let activeChannel: ReturnType<typeof supabase.channel> | null = null;
  const pendingNoteSaveTimers = noteSaveTimers.current;
  // An alert can change independently of the request. Poll only outstanding
  // alerts, without replacing the operator's unsaved fields.
  let polling = false;
  const refreshAlerts = async () => {
    if (polling || !activeChannel || document.hidden) return;
    const ids = pendingAlertIds.current;
    if (!ids.length) return;
    polling = true;
    try {
      for (let i = 0; i < ids.length && isActive; i += 50) {
        const {data, error} = await supabase.from("booking_alerts")
          .select("rental_request_id,event_id,state,updated_at,http_status,attempts")
          .in("rental_request_id", ids.slice(i, i + 50));
        if (!isActive || error || !data?.length) return;
        const latest = new Map(data.map(row => [row.rental_request_id, row]));
        setRequests(rows => rows.map(row => {
          const alert = latest.get(row.id);
          return alert && row.booking_alerts && Date.parse(alert.updated_at) > Date.parse(row.booking_alerts.updated_at)
            ? {...row, booking_alerts: alert} : row;
        }));
      }
    } finally {
      polling = false;
    }
  };
  const alertTimer = window.setInterval(() => void refreshAlerts(), 30000);

  initializeAdmin().then((channel) => {
    if (channel && isActive) {
      activeChannel = channel;
    } else if (channel) {
      void supabase.removeChannel(channel);
    }
  });

  return () => {
    isActive = false;
    window.clearInterval(alertTimer);
    mountedLifecycle.isMounted = false;
    if (activeChannel) {
      supabase.removeChannel(activeChannel);
    }

    Object.values(pendingNoteSaveTimers).forEach((timer) => {
      clearTimeout(timer);
    });
  };
}, [navigate]);

  const testRequestIds = useMemo(() => requests.filter(request => request.is_test_data === true).map(request => request.id), [requests]);
  const operationalRequests = useMemo(() => operationalDashboardRecords(requests), [requests]);

  const request = requestedId ? operationalRequests.find((item) => item.id === requestedId) : undefined;

  const filteredRequests = useMemo(() => {
    const normalizedSearchTerm = searchTerm.trim().toLowerCase();

    return operationalRequests.filter((request) => {
      const matchesSearch =
        !normalizedSearchTerm ||
        [
          request.full_name,
          request.business_name,
          request.phone,
          request.email,
          request.equipment_requested,
          request.project_type,
          request.source,
          request.assigned_to || "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedSearchTerm);

      const period = schedule(request, now);
      const matchesStatus =
        (statusFilter === "starts" && period.starts) ||
        (statusFilter === "out" && period.out) ||
        (statusFilter === "returns" && period.returns) ||
        (statusFilter === "late" && period.late) ||
        (statusFilter.startsWith("day:") && ((period.booked && period.start===statusFilter.slice(4)) ||
          ((period.booked || period.out) && period.end===statusFilter.slice(4)))) ||
        statusFilter === "all" || (request.status || "new") === statusFilter ||
        (statusFilter === "history_review" && needsRecordReview(request, now)) ||
        (statusFilter === "contact" && needsContact(request, now)) ||
        (statusFilter === "price_review" && request.status === "new" &&
          (!request.quote_amount || !["manual", "published"].includes(request.pricing_basis ?? "")));

      const matchesPayment =
        paymentFilter === "all" ||
        (request.payment_status || "unpaid") === paymentFilter;

      const matchesPriority =
        priorityFilter === "all" ||
        (request.priority || "normal") === priorityFilter;

      return matchesSearch && matchesStatus && matchesPayment && matchesPriority;
    }).sort((a,b) => {
      if (sort === "customer") return (a.business_name || a.full_name || "").localeCompare(b.business_name || b.full_name || "");
      if (sort === "recent") return 0;
      const key = sort === "start" ? "start" : "end";
      return (schedule(a,now)[key] || "zz").localeCompare(schedule(b,now)[key] || "zz");
    });
  }, [operationalRequests, searchTerm, statusFilter, paymentFilter, priorityFilter, now, sort]);

  const choose = (key: string) => {
    setSearchTerm("");
    setPriorityFilter("all");
    setPaymentFilter("all");
    setStatusFilter(key === statusFilter ? "all" : key);
    if (key !== "all" && !key.startsWith("day:") && window.matchMedia("(max-width: 680px)").matches) {
      queueHeading.current?.focus();
    }
    setSort(["out","returns","late"].includes(key) ? "end" : "recent");
  };

const hasDateConflict = (
  currentRequestId: string,
  equipmentRequested: string,
  pickupDate: string,
  returnDate: string
) => {
  return requests.some((request) => {
    if (request.id === currentRequestId) return false;
    if (request.approval_status === "reversed") return false;
    if (
      request.approval_status !== "approved" &&
      request.status === "cancelled"
    ) {
      return false;
    }

    if (request.equipment_requested !== equipmentRequested) {
      return false;
    }

    if (!request.pickup_date || !request.return_date) {
      return false;
    }

    return rentalDateRangesOverlapInclusive(
      pickupDate,
      returnDate,
      request.pickup_date,
      request.return_date
    );
     });
    };

  const updateRequestField = async (
    requestId: string,
    field: keyof RentalRequest,
    value: string | number | null
  ) => {

    if (
  field === "pickup_date" ||
  field === "return_date"
) {
  const currentRequest = requests.find(
    (request) => request.id === requestId
  );

  if (!currentRequest) return;

  const pickupDate =
    field === "pickup_date"
      ? value
      : currentRequest.pickup_date;

  const returnDate =
    field === "return_date"
      ? value
      : currentRequest.return_date;

  if (
  pickupDate &&
  returnDate &&
  hasDateConflict(
    requestId,
    currentRequest.equipment_requested,
    String(pickupDate || ""),
    String(returnDate || "")
  )
) {
  await supabase
    .from("rental_requests")
    .update({
      availability_status: "conflict",
      availability_notes:
        "Automatic conflict detected with another booking.",
    })
    .eq("id", requestId);

  setRequests((prev) =>
    prev.map((request) =>
      request.id === requestId
        ? {
            ...request,
            availability_status: "conflict",
            availability_notes:
              "Automatic conflict detected with another booking.",
          }
        : request
    )
  );

  setAdminNotice(
  "Equipment conflict detected. Availability status updated to CONFLICT."
);

  return;
}
}   
    setUpdatingId(requestId);

    const { data, error } = await supabase
      .from("rental_requests")
      .update({ [field]: value })
      .eq("id", requestId)
      .select("id").single();

    if (error || !data) {
      console.error("UPDATE REQUEST ERROR:", error);
      setAdminNotice("Could not update request.");
      setUpdatingId(null);
      return;
    }

    setRequests((prev) =>
      prev.map((request) =>
        request.id === requestId ? { ...request, [field]: value } : request
      )
    );

    setUpdatingId(null);
  };

  const changeStatus = async (current: RentalRequest, status: string) => {
    if (updatingId || current.status === status) return;
    setUpdatingId(current.id);
    try {
      const { data, error } = await supabase.from("rental_requests")
        .update({ status }).eq("id", current.id).eq("status", current.status)
        .eq("approval_status", current.approval_status).select("status").single();
      if (error || data?.status !== status) {
        setAdminNotice("Change not confirmed. Refresh and check approval before continuing.");
        return;
      }
      setRequests(items => items.map(item => item.id === current.id ? { ...item, status } : item));
      setAdminNotice("Status saved. No customer message was sent. Follow up manually.");
    } catch {
      setAdminNotice("Could not confirm the save. Refresh before retrying.");
    } finally {
      setUpdatingId(null);
    }
  };

  const saveQuoteAmount = async (requestId: string, amount: number | null) => {
    const current = requests.find(item => item.id === requestId);
    if (!current) return false;
    const update = supabase
      .from("rental_requests")
      .update({ quote_amount: amount })
      .eq("id", requestId).eq("status", "new");
    const { data, error } = await (current.quote_amount === null
      ? update.is("quote_amount", null)
      : update.eq("quote_amount", current.quote_amount))
      .select("quote_amount, pricing_basis")
      .single();

    if (error || !data) return false;

    setRequests((current) => current.map((item) =>
      item.id === requestId ? { ...item, quote_amount: data.quote_amount, pricing_basis: data.pricing_basis } : item
    ));
    return true;
  };

  const handleInternalNotesChange = (requestId: string, value: string) => {
    setRequests((prev) =>
      prev.map((request) =>
        request.id === requestId
          ? { ...request, internal_notes: value }
          : request
      )
    );

    if (noteSaveTimers.current[requestId]) {
      clearTimeout(noteSaveTimers.current[requestId]);
    }

    noteSaveTimers.current[requestId] = setTimeout(async () => {
      setSavingNoteId(requestId);

      const { error } = await supabase
        .from("rental_requests")
        .update({ internal_notes: value || null })
        .eq("id", requestId);

      if (error) {
        console.error("SAVE INTERNAL NOTES ERROR:", error);
        setAdminNotice("Could not save internal notes.");
      }

      setSavingNoteId(null);
    }, 800);
  };

  const handleCreateRentalAgreement = async (request: RentalRequest) => {
    if (agreementBusyId) return;
    setAgreementBusyId(request.id);
    setAgreementAction(null);
    try {
      const agreement = await createRentalAgreement(request.id);
      navigate(`/admin/agreement/${agreement.id}`);
      setAdminNotice(`Rental agreement created: ${agreement.agreement_number}`);
    } catch (error) {
      console.error("CREATE RENTAL AGREEMENT ERROR:", error);
      const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message : "Could not open the agreement. Please try again.";
      setAgreementAction({ id: request.id, error: message });
    } finally {
      setAgreementBusyId(null);
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);

    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("LOGOUT ERROR:", error);
      setAdminNotice("Could not log out. Please try again.");
      setIsLoggingOut(false);
      return;
    }

    navigate("/admin-login");
  };

  return (
    <>
      <SEO
        title="Admin Dashboard | Urban Cowboy Rentals"
        description="Internal rental request dashboard for Urban Cowboy Rentals."
      />

      <div className="uc-shell">
        <DeskNavigation view={requestedId ? "rentals" : view} logout={handleLogout} busy={isLoggingOut}/>
        <main className="uc-work">
          <div className="mx-auto max-w-[1440px]">
            <div ref={workspaceHeading} tabIndex={-1} className="outline-none">
              {requestedId && <h1 className="text-2xl font-bold">{isCreating?"New rental request":"Rental details"}</h1>}
              <DeskReadiness />
              {listWarning && <p role="alert" className="mb-4 rounded-md bg-amber-950 p-3 text-amber-100">{listWarning}</p>}
              {!requestedId && !view && requestLoadState==="ready" &&
                <DeskOverview requests={operationalRequests} now={now} filter={statusFilter} choose={choose}
                  offset={offset} move={n=>{setOffset(n); if(statusFilter.startsWith("day:")) setStatusFilter("all");}}/>}
            </div>
            {view === "fleet" || view === "balances" ? <OperatorTools view={view} now={now}/> : view === "settings" || view === "equipment" ? <EquipmentPricing key={view} editing={view === "settings"} /> :
              view === "agreements" || view === "invoices" || view === "reports" ? <DocumentWorkspace key={view} view={view} now={now}/> :
              view === "customers" ? (
              requestLoadState === "loading" ? <p role="status" className="mt-5 text-[#fff7ed]">Loading customers…</p> : requestLoadError ? <div role="alert" className="mt-5 text-[#fff7ed]">{requestLoadError}<button className="ml-3 underline" onClick={() => void fetchRequests()}>Retry</button></div> : <CustomerDirectory requests={operationalRequests} onChanged={() => void fetchRequests()} />
            ) : <>
            {view === "rentals" && <div className="uc-title mb-6"><h1>Rentals</h1><Link to="/admin?request=new">+ New rental</Link></div>}
            {requestedId && (
              <Link to="/admin?view=rentals" className="mt-5 inline-flex rounded-md px-1 py-2 text-sm font-semibold text-[#ffd98a] hover:underline">
                ← Back to requests
              </Link>
            )}

            {isCreating ? (
              <div className="mx-auto mt-5 max-w-3xl">
                <RentalRequestForm onCreated={async (id) => {
                  await fetchRequests();
                  navigate(`/admin?request=${encodeURIComponent(id)}`, { replace: true });
                }} />
              </div>
            ) : (
            <div className={requestedId ? "mt-4 rounded-2xl border border-[#40362c] bg-[#14120f] p-4 sm:p-6" : "uc-queue"}>
              {adminNotice && (
                <div role="status" className="mb-5 rounded-xl border border-yellow-500/25 bg-yellow-500/10 px-4 py-3 text-sm text-[#fff7ed]">
                  {adminNotice}
                </div>
              )}
              {!requestedId && (
                <div className="uc-toolbar">
                  <div className="uc-bar">
                    <h2 ref={queueHeading} tabIndex={-1}>Rental queue <span aria-live="polite">{filteredRequests.length===operationalRequests.length?filteredRequests.length:filteredRequests.length+" of "+operationalRequests.length}</span></h2>
                    {(extraFilters>0 || searchTerm || sort!=="recent") && <button onClick={()=>choose("all")}>Clear filters</button>}
                  </div>
                  <div className="uc-controls"><label className="uc-search"><Search size={16}/>
                    <input
                      type="search"
                      aria-label="Search requests"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search rentals"
                      className={queueControlClass}
                    />
                    </label>
                    <button className="uc-filter" aria-controls="queue-filters" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={16}/>Filters{extraFilters>0?" ("+extraFilters+")":""}</button>
                    <select aria-label="Sort rentals" value={sort} onChange={e=>setSort(e.target.value)} className={queueControlClass}>
                      <option value="recent">Newest first</option>
                      <option value="start">Start date</option>
                      <option value="end">Return date</option>
                      <option value="customer">Customer</option>
                    </select>
                    <button aria-label="Refresh rentals" title="Refresh rentals" onClick={fetchRequests} disabled={isRefreshingRequests || requestLoadState==="loading"}><RefreshCw className={isRefreshingRequests?"animate-spin":""} size={16}/></button>
                  </div>
                  <div id="queue-filters" hidden={!filtersOpen}>
                    <select aria-label="Request status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={queueControlClass}>
                      <option value="all">All statuses</option>
                      {statusFilter.startsWith("day:") && <option value={statusFilter}>{statusFilter.slice(4)}</option>}
                      <option value="starts">Starting today</option>
                      <option value="returns">Due today</option>
                      <option value="out">On rent</option>
                      <option value="late">Overdue</option>
                      <option value="contact">Check customer contact ({operationalRequests.filter(row => needsContact(row, now)).length})</option>
                      <option value="history_review">Past requests to review ({operationalRequests.filter(row => needsRecordReview(row, now)).length})</option>
                      <option value="price_review">Needs price review</option>
                      {statusOptions.map((status) => <option key={status} value={status}>{formatLabel(status)}</option>)}
                    </select>
                    <select aria-label="Payment status" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className={queueControlClass}>
                      <option value="all">All payments</option>
                      {paymentStatusOptions.map((status) => <option key={status} value={status}>{formatLabel(status)}</option>)}
                    </select>
                    <select aria-label="Priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={queueControlClass}>
                      <option value="all">All priorities</option>
                      {priorityOptions.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                    </select>
                  </div>
                </div>
              )}

              {requestLoadError && requestLoadState === "ready" && (
                <div
                  role="alert"
                  className="mb-6 flex flex-col gap-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-sm font-semibold text-red-300">
                    {requestLoadError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchRequests()}
                    disabled={isRefreshingRequests}
                    className="w-fit rounded-full border border-red-400/40 px-4 py-2 text-xs font-black uppercase tracking-[0.08em] text-red-200 transition hover:border-red-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isRefreshingRequests ? "Retrying..." : "Retry"}
                  </button>
                </div>
              )}

              {requestLoadState === "loading" ? (
                <p role="status" className="text-[#b8a99a]">
                  Loading requests...
                </p>
              ) : requestLoadState === "error" ? (
                <div
                  role="alert"
                  className="flex flex-col items-start gap-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-sm font-semibold text-red-300">
                    {requestLoadError || requestLoadErrorMessage}
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchRequests()}
                    disabled={isRefreshingRequests}
                    className="w-fit rounded-full border border-red-400/40 px-4 py-2 text-xs font-black uppercase tracking-[0.08em] text-red-200 transition hover:border-red-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isRefreshingRequests ? "Retrying..." : "Retry"}
                  </button>
                </div>
              ) : request ? (
                    <article key={request.id} aria-label="Request details">
                      <RentalGuide request={request} check={guide}/>
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="rounded-full bg-[#f4b000]/10 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-[#f4b000]">
                              {formatLabel(request.status || "new")}
                            </p>

                            {request.availability_status === "conflict" && (
                              <p className="rounded-full bg-red-500/15 px-3 py-1 text-xs font-semibold text-red-200">
                                Date conflict
                              </p>
                            )}

                            <p className="rounded-full border border-yellow-500/10 bg-black/30 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-[#b8a99a]">
                              {request.priority || "normal"}
                            </p>

                            <p className="rounded-full border border-yellow-500/10 bg-black/30 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-[#b8a99a]">
                              {formatLabel(request.payment_status || "unpaid")}
                            </p>
                          </div>

                          <h2 className="mt-3 text-2xl font-bold text-[#fff7ed]">
                            {request.equipment_requested}
                          </h2>

                          <p className="mt-2 break-words text-[#b8a99a]">
                            {request.customer_type === "business" && request.business_name && (
                              <strong className="text-[#fff7ed]">{request.business_name} · </strong>
                            )}
                            {request.full_name} · {request.phone} ·{" "}
                            {request.email}
                          </p>
                        </div>

                        <div className="flex flex-col gap-3">
                          <div className="rounded-2xl border border-yellow-500/10 bg-black/30 px-5 py-4 text-sm text-[#b8a99a]">
                            {new Date(request.created_at).toLocaleString()}
                          </div>

                          <select
                            id="rental-status" aria-label="Update rental status"
                            value={request.status || "new"}
                            disabled={updatingId === request.id}
                            onChange={(e) => void changeStatus(request, e.target.value)}
                            className="rounded-2xl border border-yellow-500/10 bg-black/40 px-5 py-4 text-sm font-black uppercase tracking-[0.08em] text-[#fff7ed] outline-none transition focus:border-yellow-500/40 disabled:opacity-50"
                          >
                            {nextRentalStates(request.status, request.approval_status, Number(request.quote_amount) > 0 && ["published", "manual"].includes(request.pricing_basis ?? ""))
                              .map((status) => (
                                <option key={status} value={status}>
                                  {formatLabel(status)}
                                </option>
                              ))}
                          </select>
                          <p className="max-w-sm text-sm text-[#d3c6b8]">
                            {request.approval_status !== "approved" && "Formal approval is required for release. "}
                            Status changes record activity only. Contact the customer separately.
                          </p>
                        </div>
                      </div>

                      {applicationFeatureFlags.multiItemRentalRequests && (
                        <AdminRentalRequestItemsEditor
                          rentalRequestId={request.id}
                          equipmentRequested={request.equipment_requested}
                          rentalStartDate={request.rental_start_date}
                          rentalEndDate={request.rental_end_date}
                          pickupDate={request.pickup_date}
                          returnDate={request.return_date}
                          requestStatus={request.status}
                          onSaved={fetchRequests}
                        />
                      )}

                      <div className="mt-6 grid gap-4 md:grid-cols-3">
                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Start Date
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {formatDocumentDate(request.rental_start_date)}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            End Date
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {formatDocumentDate(request.rental_end_date)}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Duration
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {request.rental_duration || "Not provided"}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Pickup / Delivery
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {request.fulfillment_type || "Not provided"}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Project Type
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {request.project_type || "Not provided"}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Source
                          </p>
                          <p className="mt-1 text-[#fff7ed]">
                            {request.source}
                          </p>
                        </div>
                      </div>

                      {request.notes && (
                        <div className="mt-6 rounded-2xl border border-yellow-500/10 bg-black/30 p-5">
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Customer Notes
                          </p>

                          <p className="mt-2 leading-relaxed text-[#b8a99a]">
                            {request.notes}
                          </p>
                        </div>
                      )}

                      {needsRecordReview(request, now) ? (
                        <p role="alert" className="mt-5 rounded-xl border border-amber-400/40 p-4 text-amber-100">
                          The return date has passed and the equipment list is missing. Check existing agreements and invoices before changing this record. Do not send a new quote.
                        </p>
                      ) : request.source === "website" && (
                        <section className="mt-5 rounded-xl border border-amber-400/30 p-4 text-sm text-amber-100">
                          <strong>Booking alert · {bookingAlertLabel(request.booking_alerts, now)}</strong>
                          <p className="mt-1">Check Sent mail before contacting the customer. If the result is unclear, call instead of sending another email.</p>
                          {request.booking_alerts && <details className="mt-2">
                            <summary className="cursor-pointer">Support details</summary>
                            <p className="break-all">Event {request.booking_alerts.event_id} · Attempts {request.booking_alerts.attempts}</p>
                          </details>}
                        </section>
                      )}
                      {(request.contact || needsContact(request, now)) && <RequestContact
                        key={"contact-" + request.id} id={request.id} contact={request.contact}
                        onConfirmed={contact => setRequests(items => items.map(item =>
                          item.id === request.id ? { ...item, contact } : item))}
                      />}
                      <div id="rental-quote" tabIndex={-1}>
                      <RentalQuoteDraft
                        customerName={request.full_name}
                        customerEmail={request.email}
                        equipment={request.equipment_requested}
                        items={request.rental_request_items}
                        fulfillment={request.fulfillment_type}
                        key={request.id}
                        savedAmount={request.quote_amount ?? null}
                        basis={request.pricing_basis}
                        editable={request.status === "new"}
                        onSave={(amount) => saveQuoteAmount(request.id, amount)}
                      />

                      </div>
                      <div className="mt-6" id="rental-documents" tabIndex={-1}>
                        <RentalDocumentWorkflowSection
                          rentalRequestId={request.id}
                          lifecycleRevision={request.approval_status}
                          onStateChange={(documentState) =>
                            setRequests((currentRequests) =>
                              currentRequests.map((currentRequest) =>
                                currentRequest.id === request.id
                                  ? {
                                      ...currentRequest,
                                      insurance_verification_status:
                                        documentState.insuranceVerificationStatus,
                                      driver_license_verification_status:
                                        documentState.driverLicenseVerificationStatus,
                                    }
                                  : currentRequest
                              )
                            )
                          }
                        />
                      </div>

                      <div className="mt-6" id="rental-approval" tabIndex={-1}>
                        <RentalApprovalChecklist
                          onChecklist={setGuide}
                          rentalRequestId={request.id}
                          onStateChange={() => void fetchRequests()}
                        />
                      </div>

                      <div className="mt-6 rounded-2xl border border-yellow-500/10 bg-black/25 p-4 sm:p-5">
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                          <p className="text-xs font-black uppercase tracking-[0.2em] text-[#f4b000]">
                            Internal Operations
                          </p>

                          <p className="max-w-md text-sm text-[#d3c6b8]">
                            Record settled payments on the issued invoice. A saved link or quote does not count as payment.
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={updatingId === request.id || agreementBusyId !== null}
                          id="rental-agreement" onClick={() => handleCreateRentalAgreement(request)}
                          className="rounded-full border border-purple-500/20 bg-purple-500/10 px-4 py-2 text-xs font-black uppercase tracking-[0.08em] text-purple-300 transition hover:border-purple-500/50 disabled:opacity-50"
                            >
                          {agreementBusyId === request.id ? "Opening Agreement..." : "Create / Open Agreement"}
                          </button>
                        {agreementAction?.id === request.id && (
                          <p role="alert" className="mt-3 text-sm text-red-300">{agreementAction.error}</p>
                        )}

                        <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                          <div>
                            <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
                              Assigned To
                            </label>

                            <input
                              type="text"
                              aria-label="Assigned to"
                              value={request.assigned_to || ""}
                              onChange={(e) =>
                                updateRequestField(
                                  request.id,
                                  "assigned_to",
                                  e.target.value
                                )
                              }
                              placeholder="Staff name"
                              className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40"
                            />
                          </div>

                          <div>
                            <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
                              Priority
                            </label>

                            <select
                              aria-label="Request priority"
                              value={request.priority || "normal"}
                              onChange={(e) =>
                                updateRequestField(
                                  request.id,
                                  "priority",
                                  e.target.value
                                )
                              }
                              className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40"
                            >
                              {priorityOptions.map((priority) => (
                                <option key={priority} value={priority}>
                                  {priority}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <p>Deposit status</p>
                            <strong>{formatLabel(request.deposit_status || "not_required")}</strong>
                          </div>
                          <div>
                            <p>Payment status</p>
                            <strong>{formatLabel(request.payment_status || "unpaid")}</strong>
                          </div>
                          <div>
                            <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
                              Delivery Status
                            </label>

                            <select
                              aria-label="Delivery status"
                              disabled={request.approval_status !== "approved" || ["completed", "cancelled"].includes(request.status)}
                              value={request.delivery_status || "not_scheduled"}
                              onChange={(e) =>
                                updateRequestField(
                                  request.id,
                                  "delivery_status",
                                  e.target.value
                                )
                              }
                              className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40"
                            >
                              {deliveryStatusOptions.filter(status => {
                                if (status === request.delivery_status) return true;
                                if (status === "returned") return ["returned","inspection"].includes(request.status);
                                if (["out_for_delivery","delivered","return_pickup_needed"].includes(status))
                                  return ["scheduled_delivery","active_rental","return_due"].includes(request.status);
                                return true;
                              }).map((status) => (
                                <option key={status} value={status}>
                                  {formatLabel(status)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
  <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
    Availability Status
  </label>

  <p className="rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 font-black uppercase tracking-[0.08em] text-[#fff7ed]">
    {formatLabel(request.availability_status || "pending_review")}
  </p>
  <p className="mt-2 text-xs text-[#8f8577]">
    Updated by the authoritative availability workflow above.
  </p>
       </div>

       <div>
         <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
           Utah Driver-License Verification
         </p>
         <p className="rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 font-black uppercase tracking-[0.08em] text-[#fff7ed]">
           {formatLabel(request.driver_license_verification_status || "pending")}
         </p>
       </div>

       <div>
         <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
           Insurance Verification
         </p>
         <p className="rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 font-black uppercase tracking-[0.08em] text-[#fff7ed]">
           {formatLabel(request.insurance_verification_status || "pending")}
         </p>
       </div>

           <div className="md:col-span-2">
             <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
                      Availability Notes
                           </label>

                            <input
                       type="text"
                       value={request.availability_notes || ""}
                              onChange={(e) =>
                             updateRequestField(
                                request.id,
                                "availability_notes",
                              e.target.value
                                  )
                                   }
                                       placeholder="Conflict reason, equipment condition, approval notes..."
                                       className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40"
                                            />
                                        </div>

                        <PaymentLinkEditor key={request.id} id={request.id} saved={request.payment_link}
                          onSave={value => setRequests(items => items.map(item =>
                            item.id === request.id ? { ...item, payment_link: value } : item
                          ))} />

                        <div className="mt-5">
                          <div className="mb-2 flex items-center justify-between gap-3">
                            <label className="block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
                              Internal Notes
                            </label>

                            {savingNoteId === request.id && (
                              <span className="text-xs font-bold text-[#f4b000]">
                                Saving...
                              </span>
                            )}
                          </div>

                          <textarea
                            rows={4}
                            value={request.internal_notes || ""}
                            onChange={(e) =>
                              handleInternalNotesChange(
                                request.id,
                                e.target.value
                              )
                            }
                            placeholder="Private team notes, prep instructions, quote reasoning, delivery details..."
                            className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40"
                          />
                        </div>

                        <div className="mt-5 rounded-2xl border border-yellow-500/10 bg-black/30 p-4">
                          <p className="text-xs font-black uppercase tracking-[0.16em] text-[#8f8577]">
                            Internal Activity Timeline
                          </p>

                          <div className="mt-4 space-y-3 text-sm text-[#b8a99a]">
                            <p>
                              <span className="font-bold text-[#fff7ed]">
                                Request created:
                              </span>{" "}
                              {new Date(request.created_at).toLocaleString()}
                            </p>

                            <p>
                              <span className="font-bold text-[#fff7ed]">
                                Current status:
                              </span>{" "}
                              {formatLabel(request.status || "new")}
                            </p>

                            <p>
                              <span className="font-bold text-[#fff7ed]">
                                Payment status:
                              </span>{" "}
                              {formatLabel(request.payment_status || "unpaid")}
                            </p>

                            <p>
                              <span className="font-bold text-[#fff7ed]">
                                Delivery status:
                              </span>{" "}
                              {formatLabel(
                                request.delivery_status || "not_scheduled"
                              )}
                            </p>
                          </div>
                        </div>
                      </div>

                    </article>
              ) : requestedId ? (
                <p role="status" className="text-[#d3c6b8]">This request is unavailable. Return to the request queue to select another.</p>
              ) : operationalRequests.length === 0 ? (
                <p className="text-[#d3c6b8]">No rental requests yet.</p>
              ) : filteredRequests.length === 0 ? (
                <p className="text-[#d3c6b8]">No requests match the current filters.</p>
              ) : (
                <RentalRequestQueue requests={filteredRequests} now={now} />
              )}
            </div>

            )}

            {!requestedId && (
              <details className="mt-5 rounded-2xl border border-[#40362c] bg-[#14120f] p-4">
                <summary className="cursor-pointer text-sm font-semibold text-[#fff7ed]">Automation history</summary>
                <div className="mt-4">
                  <AutomationLogs excludedRequestIds={testRequestIds} />
                </div>
              </details>
            )}
            </>}
          </div>
        </main>
      </div>
    </>
  );
};

export default AdminDashboardPage;

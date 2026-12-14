// Review-only renderer. No Agreement model, active clauses, RPCs, or acceptance flow.
import type { ApprovedBlock } from "../../src/utils/approvedAgreementDocument";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { cloneElement, type ReactElement } from "react";
import { PdfBrandHeader, PdfBrandFooter } from "../../src/components/document/pdf/DocumentPdfChrome";

const review = StyleSheet.create({
  marker: { position:"absolute", top:10, left:32, right:32, fontSize:7, color:"#7a4d00", fontWeight:"bold", textAlign:"center" },
  note: { marginBottom:14, padding:8, backgroundColor:"#fff8e7", borderWidth:0.75, borderColor:"#b7791f", fontSize:7.2, color:"#76572f" },
  field: { fontSize:8.2, marginBottom:6, color:"#211d18" },
  table: { marginBottom:14 },
});

type ReviewStyle = import("@react-pdf/types").Style;

interface ReviewProps {
  fixture: {
    population?: {agreementNumber?: string; sample?: boolean; approved?: boolean; status: string; effectiveAt?: string; clean?: boolean};
    blocks: ApprovedBlock[];
  };
  styles: Record<string,ReviewStyle>;
}
export default function ReviewAgreementPdf({ fixture, styles }: ReviewProps) {
  const documentNumber=fixture.population?.agreementNumber || "REVIEW-JASON";
  const sample=fixture.population?.sample===true;
  const approved=fixture.population?.approved===true;
  // Use the production footer's layout, with dynamic text to repeat reliably on
  // continuation pages produced by this long review fixture.
  const footer = PdfBrandFooter({documentType:"Agreement",documentNumber});
  const footerChildren = footer.props.children.flatMap((child: ReactElement<{children?: string; style: ReviewStyle}>,index: number) => {
    const text=child.props.children;
    if(!text)return [cloneElement(child,{key:`footer-${index}`})];
    const textStyle={...child.props.style};
    delete textStyle.height;
    delete textStyle.paddingTop;
    delete textStyle.borderTopWidth;
    return [<View key={`footer-rule-${index}`} style={child.props.style} fixed />,
      <Text key={`footer-text-${index}`} style={{...textStyle,top:759}} fixed render={()=>text} />];
  });
  return <Document title={approved?"Equipment Lease Agreement":"Jason Agreement - Review Draft"} author="Urban Cowboy Rentals LLC" subject={approved?"Snapshot-backed equipment lease agreement":"Review only; source wording and amounts retained; not for customer signature"} language="en-US">
    <Page size="LETTER" style={styles.page} wrap>
      {(!approved || sample) && <Text style={review.marker} fixed render={()=>approved?"SAMPLE DATA — NOT FOR CUSTOMER USE":`REVIEW DRAFT — NOT FOR CUSTOMER SIGNATURE${sample?" — SAMPLE DATA":""}`} />}
      {footerChildren}
      <PdfBrandHeader documentType="Equipment Lease Agreement" documentNumber={documentNumber} status={approved && fixture.population?fixture.population.status:"review draft"} dateLabel={fixture.population?"Stored effective":"Review fixture"} dateValue={fixture.population?.effectiveAt || "2026-10-12"} />
      {!approved && <Text style={review.note}>{fixture.population?.clean
        ? `REVIEW DRAFT — NOT FOR CUSTOMER SIGNATURE${sample ? " — SAMPLE DATA" : ""}. Known details are populated. Blank fields require completion when applicable; signatures and authorization are not recorded for these proposed terms. Recorded charges are shown; source reference prices and policy provisions remain pending reconciliation. See the separate staff checklist for pending decisions and proposed wording changes.`
        : fixture.population
        ? `${sample?"REVIEW DRAFT — NOT FOR CUSTOMER SIGNATURE. SAMPLE DATA: fictional customer, rental, and recorded evidence from a local snapshot fixture. All dates, amounts, contacts, and evidence examples are sample data.":"REVIEW DRAFT — NOT FOR CUSTOMER SIGNATURE. Details come from the supplied persisted Agreement snapshot."} Existing snapshot fields populate supported details; unresolved fields are marked. Acceptance and authorization evidence belongs to the stored Agreement only, not Jason’s proposed terms. No signature or lessor execution is represented. Jason’s source reference prices, deposits, and legal-policy conflicts remain unresolved.`
        : "REVIEW DRAFT — NOT FOR CUSTOMER SIGNATURE. Source: Jason’s 18-page Rental Agreement for Alex to view.pdf. Source wording, placeholders, duplicate text, equipment identifiers and amounts are retained for comparison, except the Schedule 1 omissions identified in the accompanying report. No sample renter, transaction, approval, or signature is represented."}</Text>}
      {fixture.blocks.map((block: ApprovedBlock,index: number) => {
        const { rows, widths, notes, text } = block;
        if(block.kind==="section" && block.title) return <View key={index} style={{marginTop:8,marginBottom:10}} minPresenceAhead={fixture.population?.clean&&["EXHIBIT A","EXHIBIT B","EXHIBIT C"].includes(block.title)?450:fixture.population&&["EXHIBIT C","EXHIBIT D"].includes(block.title)?180:80} wrap={false}>
          <Text style={styles.sectionTitle}>{block.title}</Text>
          <Text style={styles.clauseTitle}>{block.subtitle}</Text>
        </View>;
        if(block.kind==="notice") return <Text key={index} style={review.note}>{text}</Text>;
        if(block.kind==="details" && rows) return <View key={index} style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>{block.title}</Text>
          <View style={styles.twoColumn}>{[0,1].map(column=><View key={column} style={styles.column}>
            {rows.filter((_row: string[],r: number)=>r%2===column).map(([label,value]: string[],r: number)=><View key={r} style={styles.detailRow}>
              <Text style={styles.detailLabel}>{label}</Text><Text style={value.startsWith("sha256:")?{...styles.detailValue,fontSize:6.2}:styles.detailValue}>{value.startsWith("sha256:")?value.match(/.{1,20}/g)?.join("\n"):value}</Text>
            </View>)}
          </View>)}</View>
        </View>;
        if(block.kind==="transactionItems" && rows && notes) return <View key={index} style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>{block.title}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader}>{["Equipment","Serial / VIN","Rental period","Qty","Daily rate","Days","Amount"].map((label,c)=><Text key={c} style={[styles.cell,{width:`${[26,14,22,6,12,6,14][c]}%`}]}>{label}</Text>)}</View>
            {rows.map((row: string[],r: number)=><View key={r} style={styles.tableRow} wrap={false}>{row.map((value,c)=><Text key={c} style={[styles.cell,{width:`${[26,14,22,6,12,6,14][c]}%`,textAlign:c>=3?"right":"left"}]}>{c===1&&value.length>10&&!value.startsWith("[UNRESOLVED")?value.match(/.{1,6}/g)?.join("\n"):value}</Text>)}</View>)}
          </View>
          {notes.map((note: string,r: number)=><Text key={r} style={{...styles.equipmentNotes,marginTop:4}}>Stored item note: {note}</Text>)}
        </View>;
        if(block.kind==="financials" && rows) return <View key={index} style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>{block.title}</Text><View style={styles.financials}>{rows.map(([label,value]: string[],r: number)=><View key={r} style={r===rows.length-1?[styles.financialRow,styles.totalRow]:styles.financialRow}>
            <Text style={styles.financialLabel}>{label}</Text><Text style={styles.financialValue}>{value}</Text>
          </View>)}</View>
        </View>;
        if(block.kind==="table" && rows && widths) return <View key={index} style={[styles.table,review.table]} wrap={!fixture.population}>
          {rows.map((row: string[],r: number)=><View key={r} style={r===0?styles.tableHeader:styles.tableRow} wrap={false}>
            {row.map((cell,c)=><Text key={c} style={[styles.cell,{width:`${widths[c]}%`,textAlign:c>0&&rows[0][c].includes("Rate")?"right":"left"}]}>{cell}</Text>)}
          </View>)}
        </View>;
        if(typeof text !== "string") throw new Error("Invalid Agreement block at position " + index);
        if(block.kind==="field") {
          const signature=/Signature:|Representative:|^By:/.test(text);
          return <View key={index} wrap={false} style={signature ? {...styles.signatureLine,marginTop:10,marginBottom:6} : {}}><Text style={review.field}>{text.replaceAll("☐","[ ]")}</Text></View>;
        }
        // Match source numbered section starts without changing or relocating words.
        if (!("text" in block)) throw new Error("Unsupported review block");
        const numbered=/^\d+\.(?:\d+[A-Z]?)?\s/.test(text);
        const shortHeading=text.length<130 && (/^[A-Z /-]+$/.test(text)||text==="Authorization"||text==="Security Deposit Disclosure"||text==="[Signature Page to Equipment Lease]"||(numbered&&(/^\d+\.(?:\d+[A-Z]?)?\s[^.]+\.$/.test(text)||text===text.toUpperCase())));
        return <View key={index} style={{marginBottom:7}} minPresenceAhead={shortHeading?80:0} wrap={!shortHeading}><Text style={shortHeading?{...styles.clauseTitle,marginTop:8,marginBottom:5}:styles.clauseBody} orphans={3} widows={3}>
          {numbered?<><Text style={{fontFamily:"Helvetica",fontWeight:"bold"}}>{text.match(/^\d+\.(?:\d+[A-Z]?)?\s/)?.[0]}</Text>{text.replace(/^\d+\.(?:\d+[A-Z]?)?\s/,"")}</>:text}
        </Text></View>;
      })}
    </Page>
  </Document>;
}

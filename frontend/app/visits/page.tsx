import type { Metadata } from "next";
import { VisitLedgerPage } from "@/components/goal-desk";
import { WorkspaceHeader } from "@/components/workspace-header";

export const metadata: Metadata = {
  title: "訪問予約台帳 | Sales Artex",
  description: "訪問の空き枠を登録し、確定した訪問予約を確認できます。",
};

export default function VisitsPage() {
  return (
    <>
      <WorkspaceHeader page="visits"/>
      <main id="main-content" tabIndex={-1}>
        <VisitLedgerPage/>
      </main>
    </>
  );
}

import type { Metadata } from "next";
import { ReferenceTest } from "@/components/reference-test";
import { WorkspaceHeader } from "@/components/workspace-header";
import "@/components/reference-test.css";

export const metadata: Metadata = {
  title: "資料・訪問枠の質問テスト | Sales Artex",
  description: "参照資料や訪問枠を指定して、質問に対する回答と根拠を確認できます。",
};

export default function ReferencePage() {
  return <>
    <WorkspaceHeader page="reference"/>
    <ReferenceTest/>
  </>;
}

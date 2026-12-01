"use client";

import Link from "next/link";

const pages = [
  { id: "desk", href: "/", label: "商談デスク" },
  { id: "reference", href: "/reference/", label: "参照回答テスト" },
  { id: "visits", href: "/visits/", label: "訪問予約台帳" },
] as const;

export function WaveMark() {
  return <span className="wave-mark" aria-hidden="true"><i/><i/><i/><i/><i/></span>;
}

export function WorkspaceHeader({ page, session }: {
  page: typeof pages[number]["id"];
  session?: { active: boolean; label: string };
}) {
  return (
    <>
      <a className="skip-link" href="#main-content">メインコンテンツへ</a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" href="/" prefetch={false} lang="en"><WaveMark/>Sales Artex</Link>
          <nav className="desk-nav" aria-label="メインメニュー">
            {pages.map(item => <Link key={item.id} href={item.href} prefetch={false}
              aria-current={page === item.id ? "page" : undefined}
              onNavigate={event => {
                if (session?.active && item.id !== page && !window.confirm("画面を移動すると、進行中の商談と会話ログが閉じます。移動しますか？")) {
                  event.preventDefault();
                }
              }}>
              {item.label}
            </Link>)}
          </nav>
          {session && <div className="session-state" data-active={session.active || undefined}>
            <span className="status-dot" aria-hidden="true"/>
            {session.label}
          </div>}
        </div>
      </header>
    </>
  );
}

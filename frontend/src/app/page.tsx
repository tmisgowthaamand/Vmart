"use client";

import React, { useEffect, useState } from "react";
import { VMartProvider, useVMart } from "@/lib/store";
import { AppHeader } from "@/components/AppHeader";
import { LoginView } from "@/components/LoginView";
import { AdminPortal } from "@/components/admin/AdminPortal";
import { LabPortal } from "@/components/lab/LabPortal";
import { OutlabPortal } from "@/components/outlab/OutlabPortal";
import { Toast } from "@/components/SharedUI";

function VMartAppShell() {
  const { user, activeTab, authReady } = useVMart();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [mounted, user?.role, user?.id, activeTab]);

  if (!mounted || !authReady) {
    return <div className="min-h-screen bg-[var(--bg)]" />;
  }

  if (!user) {
    return (
      <>
        <LoginView />
        <Toast />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <AppHeader />
      <main className="pb-10">
        {user.role === "admin" && <AdminPortal />}
        {user.role === "client" && <LabPortal />}
        {user.role === "outlab" && <OutlabPortal />}
      </main>
      <Toast />
    </div>
  );
}

export default function HomePage() {
  return (
    <VMartProvider>
      <VMartAppShell />
    </VMartProvider>
  );
}

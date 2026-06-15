"use client"

import type React from "react"
import { useEffect, useState } from "react"
import { PanelRightClose, PanelRightOpen } from "lucide-react"
import { RewardsProvider } from "../components/rewards/rewards-context"
import { SelectedTokenProvider } from "../components/dashboard/selected-token"
import { Sidebar } from "../components/dashboard/sidebar"
import { Navbar } from "../components/dashboard/navbar"
import { RightSidebar } from "../components/dashboard/right-sidebar"
import { cn } from "@/app/lib/utils"

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [rightOpen, setRightOpen] = useState(true)

  // remember the user's choice
  useEffect(() => {
    try {
      const saved = localStorage.getItem("bazigr:rightOpen")
      if (saved !== null) setRightOpen(saved === "1")
    } catch {}
  }, [])

  const toggleRight = () =>
    setRightOpen((v) => {
      const next = !v
      try {
        localStorage.setItem("bazigr:rightOpen", next ? "1" : "0")
      } catch {}
      return next
    })

  return (
    <RewardsProvider>
     <SelectedTokenProvider>
      <div
        className="flex h-screen text-white overflow-hidden relative"
        style={{
          backgroundImage: "url(/images/background.png)",
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
        }}
      >
        {/* Sidebar */}
        <Sidebar />

        {/* Main Content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Navbar */}
          <Navbar />

          {/* Content Area */}
          <div className="flex-1 flex overflow-hidden">
            {/* Main Content */}
            <main className="flex-1 overflow-y-auto">
              <div className="p-6">{children}</div>
            </main>

            {/* Collapsible Right Sidebar */}
            <div className="relative flex shrink-0">
              {/* Toggle tab sits on the divider, always visible */}
              <button
                type="button"
                onClick={toggleRight}
                aria-label={rightOpen ? "Collapse panel" : "Expand panel"}
                title={rightOpen ? "Collapse panel" : "Expand panel"}
                className="absolute -left-3.5 top-5 z-20 w-7 h-7 rounded-full bg-black/50 backdrop-blur border border-white/15 text-white/70 hover:bg-black/70 hover:text-white flex items-center justify-center transition-colors"
              >
                {rightOpen ? (
                  <PanelRightClose className="w-4 h-4" />
                ) : (
                  <PanelRightOpen className="w-4 h-4" />
                )}
              </button>

              <div
                className={cn(
                  "h-full overflow-hidden transition-[width] duration-300 ease-in-out",
                  rightOpen
                    ? "w-100 border-l-2 border-dashed border-white/20 my-6"
                    : "w-0"
                )}
              >
                <RightSidebar />
              </div>
            </div>
          </div>
        </div>
      </div>
     </SelectedTokenProvider>
    </RewardsProvider>
  )
}

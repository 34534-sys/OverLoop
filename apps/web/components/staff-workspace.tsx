"use client";

import { CalendarDays, Package, ReceiptText, Wrench } from "lucide-react";
import { StaffCounter } from "./staff-counter";
import { StaffLots } from "./staff-lots";
import { StaffParts } from "./staff-parts";
import { AppointmentsList } from "./appointments-list";
import { Tabs } from "./tabs";

export function StaffWorkspace() {
  return (
    <Tabs label="งานเจ้าหน้าที่" variant="pill" tabs={[
      { id: "counter", label: "รับของ", icon: <ReceiptText size={20} aria-hidden />, content: <StaffCounter /> },
      { id: "parts", label: "อะไหล่", icon: <Wrench size={20} aria-hidden />, content: <StaffParts /> },
      { id: "lots", label: "ล็อตและป้าย", icon: <Package size={20} aria-hidden />, content: <StaffLots /> },
      { id: "appointments", label: "นัดหมาย", icon: <CalendarDays size={20} aria-hidden />, content: <AppointmentsList staff /> },
    ]} />
  );
}

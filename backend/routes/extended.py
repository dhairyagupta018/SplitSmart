from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import AuthContext, require_user

router = APIRouter(prefix="/api", tags=["Hostel, reminders and automation"])


class HostelDetailsUpdate(BaseModel):
    hostel_name: Optional[str] = Field(default=None, max_length=120)
    block_name: Optional[str] = Field(default=None, max_length=80)
    floor_name: Optional[str] = Field(default=None, max_length=80)
    academic_year: Optional[str] = Field(default=None, max_length=40)


class RoomCreate(BaseModel):
    group_id: str
    room_code: str = Field(min_length=1, max_length=40)
    capacity: int = Field(default=4, ge=1, le=30)
    floor_name: Optional[str] = Field(default=None, max_length=80)
    notes: Optional[str] = Field(default=None, max_length=500)


class RoomAssign(BaseModel):
    user_id: str


class ReminderCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    message: str = Field(min_length=1, max_length=1000)
    remind_at: datetime


class PreferencesUpdate(BaseModel):
    group_updates: bool = True
    expense_updates: bool = True
    settlement_updates: bool = True
    reminders: bool = True
    email_notifications: bool = False


def _raise_db_error(label: str, exc: Exception):
    message = str(exc)
    if "permission" in message.lower() or "row-level security" in message.lower():
        raise HTTPException(403, f"You do not have permission to {label}.")
    raise HTTPException(400, f"Could not {label}: {message[:300]}")


@router.post("/groups/{group_id}/recurring/generate-due")
def generate_due_recurring(group_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        result = ctx.client.rpc("generate_due_recurring_expenses", {"p_group_id": group_id}).execute()
        return {"generated_count": int(result.data or 0), "message": "Due recurring expenses processed."}
    except Exception as exc:
        _raise_db_error("generate due recurring expenses (only group admins can run this)", exc)


@router.get("/groups/{group_id}/hostel")
def get_hostel(group_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        details_result = ctx.client.table("hostel_group_details").select("*").eq("group_id", group_id).maybe_single().execute()
        rooms = ctx.client.table("hostel_rooms").select("id,group_id,room_code,capacity,floor_name,notes,created_at").eq("group_id", group_id).order("room_code").execute().data or []
        room_ids = [room["id"] for room in rooms]
        assignments = ctx.client.table("hostel_room_members").select("id,room_id,user_id,assigned_at").in_("room_id", room_ids).execute().data if room_ids else []
        try:
            members = ctx.client.rpc("get_group_member_profiles", {"p_group_id": group_id}).execute().data or []
        except Exception:
            members = []
        return {"details": details_result.data, "rooms": rooms, "assignments": assignments or [], "members": members}
    except Exception as exc:
        _raise_db_error("load hostel management data", exc)


@router.put("/groups/{group_id}/hostel/details")
def update_hostel_details(group_id: str, payload: HostelDetailsUpdate, ctx: AuthContext = Depends(require_user)):
    row = payload.model_dump() | {"group_id": group_id, "updated_at": datetime.now(timezone.utc).isoformat()}
    try:
        result = ctx.client.table("hostel_group_details").upsert(row, on_conflict="group_id").execute()
        return result.data[0] if result.data else row
    except Exception as exc:
        _raise_db_error("save hostel details", exc)


@router.post("/hostel/rooms", status_code=201)
def create_hostel_room(payload: RoomCreate, ctx: AuthContext = Depends(require_user)):
    row = payload.model_dump() | {"created_by": ctx.user_id, "room_code": payload.room_code.strip()}
    try:
        result = ctx.client.table("hostel_rooms").insert(row).execute()
        return result.data[0]
    except Exception as exc:
        _raise_db_error("create hostel room (group admins only)", exc)


@router.post("/hostel/rooms/{room_id}/assign", status_code=201)
def assign_hostel_room(room_id: str, payload: RoomAssign, ctx: AuthContext = Depends(require_user)):
    try:
        room_result = ctx.client.table("hostel_rooms").select("id,group_id,capacity").eq("id", room_id).single().execute()
        room = room_result.data
        membership = ctx.client.table("group_members").select("id").eq("group_id", room["group_id"]).eq("user_id", payload.user_id).limit(1).execute()
        if not membership.data:
            raise HTTPException(400, "Choose a registered member of this hostel group.")
        current = ctx.client.table("hostel_room_members").select("id,user_id").eq("room_id", room_id).execute().data or []
        if any(row["user_id"] == payload.user_id for row in current):
            raise HTTPException(409, "This member is already assigned to this room.")
        if len(current) >= int(room["capacity"]):
            raise HTTPException(409, "This room has reached its capacity.")
        existing_room_ids = [r["id"] for r in (ctx.client.table("hostel_rooms").select("id").eq("group_id", room["group_id"]).execute().data or [])]
        if existing_room_ids:
            existing = ctx.client.table("hostel_room_members").select("id,room_id").in_("room_id", existing_room_ids).eq("user_id", payload.user_id).execute().data or []
            if existing:
                raise HTTPException(409, "This member is already assigned to another room in this group.")
        result = ctx.client.table("hostel_room_members").insert({"room_id": room_id, "user_id": payload.user_id, "assigned_by": ctx.user_id}).execute()
        return result.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        _raise_db_error("assign hostel room (group admins only)", exc)


@router.delete("/hostel/rooms/{room_id}/members/{user_id}")
def remove_hostel_room_member(room_id: str, user_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        result = ctx.client.table("hostel_room_members").delete().eq("room_id", room_id).eq("user_id", user_id).execute()
        return {"success": True, "removed": len(result.data or [])}
    except Exception as exc:
        _raise_db_error("remove hostel room assignment (group admins only)", exc)


@router.get("/notification-preferences")
def get_notification_preferences(ctx: AuthContext = Depends(require_user)):
    try:
        result = ctx.client.table("notification_preferences").select("*").eq("user_id", ctx.user_id).maybe_single().execute()
        if result.data:
            return result.data
        return {"user_id": ctx.user_id, "group_updates": True, "expense_updates": True,
                "settlement_updates": True, "reminders": True, "email_notifications": False}
    except Exception as exc:
        _raise_db_error("load notification preferences", exc)


@router.put("/notification-preferences")
def update_notification_preferences(payload: PreferencesUpdate, ctx: AuthContext = Depends(require_user)):
    row = payload.model_dump() | {"user_id": ctx.user_id, "updated_at": datetime.now(timezone.utc).isoformat()}
    try:
        result = ctx.client.table("notification_preferences").upsert(row, on_conflict="user_id").execute()
        return result.data[0] if result.data else row
    except Exception as exc:
        _raise_db_error("save notification preferences", exc)


@router.get("/groups/{group_id}/reminders")
def list_group_reminders(group_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        return ctx.client.table("group_reminders").select("*").eq("group_id", group_id).order("remind_at").execute().data or []
    except Exception as exc:
        _raise_db_error("load group reminders", exc)


@router.post("/groups/{group_id}/reminders", status_code=201)
def create_group_reminder(group_id: str, payload: ReminderCreate, ctx: AuthContext = Depends(require_user)):
    if payload.remind_at.tzinfo is None:
        raise HTTPException(422, "Reminder date/time must include a timezone.")
    if payload.remind_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "Choose a future reminder time.")
    row = payload.model_dump(mode="json") | {"group_id": group_id, "created_by": ctx.user_id}
    try:
        result = ctx.client.table("group_reminders").insert(row).execute()
        return result.data[0]
    except Exception as exc:
        _raise_db_error("create reminder (group admins only)", exc)


@router.post("/reminders/process-due")
def process_due_reminders(ctx: AuthContext = Depends(require_user)):
    try:
        result = ctx.client.rpc("deliver_due_group_reminders", {}).execute()
        return {"delivered_reminders": int(result.data or 0)}
    except Exception as exc:
        _raise_db_error("deliver due reminders (group admins only)", exc)

from fastapi import APIRouter, Depends, HTTPException, Query
from backend.auth import require_user, AuthContext
from backend.schemas import BudgetCreate, RecurringCreate
from datetime import date

router = APIRouter(prefix="/api", tags=["SplitSmart"])

@router.get("/me")
def me(ctx: AuthContext = Depends(require_user)):
    result = ctx.client.table("profiles").select("id,full_name,username,upi_id,avatar_url,created_at").eq("id", ctx.user_id).maybe_single().execute()
    return {"user_id": ctx.user_id, "profile": result.data}

@router.get("/groups/{group_id}/analytics")
def group_analytics(group_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        member = ctx.client.table("group_members").select("id").eq("group_id", group_id).eq("user_id", ctx.user_id).limit(1).execute()
        if not member.data:
            raise HTTPException(403, "You are not a member of this group.")
        expenses = ctx.client.table("expenses").select("id,title,category,amount_paise,paid_by,expense_date,created_at").eq("group_id", group_id).execute().data or []
        ids = [e["id"] for e in expenses]
        splits = ctx.client.table("expense_splits").select("expense_id,user_id,amount_paise").in_("expense_id", ids).execute().data if ids else []
        category_totals = {}
        paid = 0
        owed = 0
        for e in expenses:
            category = e.get("category") or "other"
            category_totals[category] = category_totals.get(category, 0) + int(e["amount_paise"])
            if e.get("paid_by") == ctx.user_id:
                paid += int(e["amount_paise"])
        for s in splits or []:
            if s.get("user_id") == ctx.user_id:
                owed += int(s["amount_paise"])
        return {"expense_count": len(expenses), "total_amount_paise": sum(int(e["amount_paise"]) for e in expenses),
                "paid_by_me_paise": paid, "my_share_paise": owed, "net_before_settlements_paise": paid-owed,
                "category_totals_paise": category_totals, "expenses": expenses}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, f"Could not load analytics: {exc}")

@router.get("/groups/{group_id}/budgets")
def list_budgets(group_id: str, ctx: AuthContext = Depends(require_user)):
    return ctx.client.table("budgets").select("*").eq("group_id", group_id).order("created_at", desc=True).execute().data or []

@router.post("/budgets", status_code=201)
def create_budget(payload: BudgetCreate, ctx: AuthContext = Depends(require_user)):
    row = payload.model_dump(mode="json") | {"created_by": ctx.user_id}
    try:
        return ctx.client.table("budgets").insert(row).execute().data[0]
    except Exception as exc:
        raise HTTPException(400, f"Could not create budget: {exc}")

@router.delete("/budgets/{budget_id}")
def delete_budget(budget_id: str, ctx: AuthContext = Depends(require_user)):
    try:
        ctx.client.table("budgets").delete().eq("id", budget_id).execute()
        return {"success": True}
    except Exception as exc:
        raise HTTPException(400, f"Could not delete budget: {exc}")

@router.get("/groups/{group_id}/recurring")
def list_recurring(group_id: str, ctx: AuthContext = Depends(require_user)):
    return ctx.client.table("recurring_expenses").select("*").eq("group_id", group_id).order("next_due").execute().data or []

@router.post("/recurring", status_code=201)
def create_recurring(payload: RecurringCreate, ctx: AuthContext = Depends(require_user)):
    row = payload.model_dump(mode="json") | {"created_by": ctx.user_id}
    try:
        return ctx.client.table("recurring_expenses").insert(row).execute().data[0]
    except Exception as exc:
        raise HTTPException(400, f"Could not create recurring expense: {exc}")

@router.patch("/recurring/{item_id}/toggle")
def toggle_recurring(item_id: str, active: bool = Query(...), ctx: AuthContext = Depends(require_user)):
    try:
        result = ctx.client.table("recurring_expenses").update({"is_active": active}).eq("id", item_id).execute()
        if not result.data:
            raise HTTPException(404, "Recurring expense not found or access denied.")
        return result.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, f"Could not update recurring expense: {exc}")

@router.get("/groups/{group_id}/activity")
def group_activity(group_id: str, limit: int = Query(50, ge=1, le=200), ctx: AuthContext = Depends(require_user)):
    return ctx.client.table("activity_logs").select("*").eq("group_id", group_id).order("created_at", desc=True).limit(limit).execute().data or []

@router.get("/groups/{group_id}/export")
def export_group(group_id: str, ctx: AuthContext = Depends(require_user)):
    expenses = ctx.client.table("expenses").select("id,title,category,amount_paise,paid_by,expense_date,notes").eq("group_id", group_id).order("expense_date", desc=True).execute().data or []
    return {"group_id": group_id, "currency": "INR", "amount_unit": "paise", "expenses": expenses}

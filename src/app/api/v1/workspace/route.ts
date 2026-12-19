import { NextResponse } from "next/server";
import {
  requireTenantContext,
  UnauthorizedTenantContextError,
} from "@/lib/tenant";

/**
 * Minimal authenticated API v1 bootstrap endpoint.
 *
 * The active-organization cookie is only a selector: requireTenantContext
 * revalidates the caller's session and active membership before returning
 * tenant information. Never cache this response because it is user-specific.
 */
export async function GET() {
  try {
    const tenant = await requireTenantContext();

    return NextResponse.json(
      {
        data: {
          organization: {
            id: tenant.organizationId,
            name: tenant.organizationName,
            slug: tenant.organizationSlug,
          },
          membershipId: tenant.membershipId,
          permissions: [...tenant.permissions].sort(),
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
          Vary: "Cookie",
        },
      },
    );
  } catch (error) {
    if (error instanceof UnauthorizedTenantContextError) {
      return NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: error.message } },
        {
          status: 401,
          headers: { "Cache-Control": "private, no-store, max-age=0" },
        },
      );
    }

    // Keep internal database and infrastructure details out of API responses.
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } },
      {
        status: 500,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      },
    );
  }
}

# Authentication & Routing Flow

This document explains how authentication and routing work together in your application, including which routes are protected and how.

## Overview

Your application uses **Better Auth** with several plugins (admin, organization, API keys, multi-session) and implements a multi-tenant architecture with organization-based subdomains. The auth flow is tightly integrated with routing through middleware that runs before most routes.

## Key Components

### Server-Side Auth ([auth.ts](file:///home/eivind/emelleby/kns-new/src/lib/auth.ts))
- **Better Auth** with Prisma adapter (SQLite)
- **Plugins**: admin, organization, apiKey, multiSession
- **Session duration**: 7 days
- **Email/password** authentication (no email verification required)

### Client-Side Auth ([auth-client.ts](file:///home/eivind/emelleby/kns-new/src/lib/auth-client.ts))
- Client-side auth instance with matching plugins
- Used for admin operations, organization management, and API key handling

### Middleware ([middlewareFunctions.ts](file:///home/eivind/emelleby/kns-new/src/lib/middlewareFunctions.ts))
- **Session context**: Retrieves user session from request headers
- **Organization context**: Extracts org from subdomain and validates user membership
- **Conditional execution**: Skips for `/api/auth/*` routes

---

## Request Flow Diagram

```mermaid
flowchart TD
    Start([Incoming Request]) --> Init[Initialize Services<br/>setupDb]
    Init --> CheckAuth{Is /api/auth/* route?}
    
    CheckAuth -->|Yes| AuthHandler[Better Auth Handler<br/>Skip middleware]
    AuthHandler --> AuthResponse([Auth Response])
    
    CheckAuth -->|No| SessionSetup[Setup Session Context<br/>auth.api.getSession]
    SessionSetup --> HasSession{Session found?}
    
    HasSession -->|Yes| SetUser[Set ctx.user & ctx.session]
    HasSession -->|No| SetNull[Set ctx.user = null<br/>ctx.session = null]
    
    SetUser --> OrgSetup[Setup Organization Context]
    SetNull --> OrgSetup
    
    OrgSetup --> ExtractOrg{Extract org from<br/>subdomain?}
    
    ExtractOrg -->|No subdomain| NoOrg[ctx.organization = null<br/>ctx.userRole = null]
    ExtractOrg -->|Has subdomain| FindOrg[Query DB for organization]
    
    FindOrg --> OrgExists{Org exists?}
    
    OrgExists -->|No| OrgNotFound[ctx.orgError = ORG_NOT_FOUND<br/>Redirect to /orgs/new]
    OrgExists -->|Yes| CheckMembership{User logged in?}
    
    CheckMembership -->|No| OrgNoUser[ctx.organization = org<br/>ctx.userRole = null]
    CheckMembership -->|Yes| QueryMembership[Check user membership]
    
    QueryMembership --> IsMember{Is member?}
    
    IsMember -->|No| NoAccess[ctx.orgError = NO_ACCESS<br/>Redirect to /user/login]
    IsMember -->|Yes| SetRole[ctx.organization = org<br/>ctx.userRole = role]
    
    NoOrg --> RouteHandler[Route Handler]
    OrgNoUser --> RouteHandler
    SetRole --> RouteHandler
    OrgNotFound --> ErrorResponse([Redirect Response])
    NoAccess --> ErrorResponse
    
    RouteHandler --> RouteProtection{Route requires auth?}
    
    RouteProtection -->|Yes| CheckUser{ctx.user exists?}
    RouteProtection -->|No| PublicRoute[Render Route]
    
    CheckUser -->|No| LoginRedirect([Redirect to /user/login])
    CheckUser -->|Yes| CheckRole{Requires admin?}
    
    CheckRole -->|No| AuthorizedRoute[Render Route]
    CheckRole -->|Yes| IsAdmin{ctx.user.role<br/>== 'admin'?}
    
    IsAdmin -->|No| Forbidden([403 Forbidden])
    IsAdmin -->|Yes| AdminRoute[Render Admin Route]
    
    PublicRoute --> Response([Response])
    AuthorizedRoute --> Response
    AdminRoute --> Response
```

---

## Route Protection Matrix

### Public Routes (No Auth Required)
| Route | Description | Middleware |
|-------|-------------|------------|
| `/api/auth/*` | Better Auth endpoints | **Skipped** |
| `/user/login` | Login page | Session context only |
| `/user/signup` | Signup page | Session context only |
| `/org-not-found` | Error page | Session context only |
| `/no-access` | Error page | Session context only |

### Protected Routes (Auth Required)
| Route | Auth Check | Additional Checks | Redirect On Fail |
|-------|------------|-------------------|------------------|
| `/protected` | `ctx.user` must exist | None | `/user/login` |
| `/api/protected` | `ctx.session` must exist | None | 401 Unauthorized |
| `/` (with subdomain) | `ctx.user` must exist | Must have `ctx.userRole` | `/user/login` |
| `/dashboard` | `ctx.user` must exist | Organization context | `/user/login` |

### Admin Routes
| Route | Auth Check | Role Check | Access Method |
|-------|------------|------------|---------------|
| `/admin` | `ctx.user` must exist | `ctx.user.role == 'admin'` | Admin plugin functions |

### Organization Routes
| Route | Description | Requirements |
|-------|-------------|--------------|
| `/orgs/new` | Create organization | User must be logged in |
| `/` (subdomain) | Org dashboard | User must be member with role |

---

## Subdomain-Based Multi-Tenancy

### Subdomain Extraction Logic

The system extracts organization slugs from subdomains:

```typescript
// Examples:
// acme.localhost:5174 → "acme"
// acme.yoursite.com → "acme"
// acme.yourapp.workers.dev → "acme"
```

### Organization Context Flow

1. **Extract subdomain** → organization slug
2. **Query database** for organization by slug
3. **Check user membership** (if logged in)
4. **Set context**:
   - `ctx.organization`: The organization object
   - `ctx.userRole`: User's role in the org (e.g., "owner", "member")
   - `ctx.orgError`: Error state if any

### Organization Error Handling

| Error | Condition | Action |
|-------|-----------|--------|
| `ORG_NOT_FOUND` | Subdomain org doesn't exist | Redirect to main domain `/orgs/new?suggested={slug}` |
| `NO_ACCESS` | User not a member | Redirect to `/user/login` |
| `ERROR` | Database error | Set error state |

---

## Middleware Execution Order

```mermaid
sequenceDiagram
    participant Request
    participant Worker
    participant Middleware
    participant Auth
    participant DB
    participant Route

    Request->>Worker: Incoming request
    Worker->>Middleware: setCommonHeaders()
    Worker->>Middleware: initializeServices()
    Middleware->>DB: setupDb()
    
    alt Auth route (/api/auth/*)
        Middleware->>Auth: Skip middleware
        Auth->>Request: Handle auth request
    else Other routes
        Middleware->>Auth: setupSessionContext()
        Auth->>Auth: auth.api.getSession(headers)
        Auth-->>Middleware: session data
        Middleware->>DB: setupOrganizationContext()
        DB-->>Middleware: org data + membership
        
        alt Has org error
            Middleware->>Request: Redirect response
        else No error
            Middleware->>Route: Continue to route handler
            Route->>Route: Check route protection
            
            alt Protected route
                Route->>Route: Check ctx.user
                alt No user
                    Route->>Request: Redirect to /user/login
                else Has user
                    Route->>Request: Render route
                end
            else Public route
                Route->>Request: Render route
            end
        end
    end
```

---

## Admin Plugin Functions

The admin plugin provides these functions (used in [admin/functions.ts](file:///home/eivind/emelleby/kns-new/src/app/pages/admin/functions.ts)):

### User Management
- `createUser()` - Create new user with role
- `listUsers()` - List all users with pagination/filtering
- `setUserRole()` - Change user role
- `removeUser()` - Hard delete user

### User Banning
- `banUser()` - Ban user with reason and expiry
- `unbanUser()` - Remove ban

### Session Management
- `listUserSessions()` - View all sessions for a user
- `revokeUserSession()` - Revoke specific session
- `revokeAllUserSessions()` - Revoke all sessions

### Impersonation
- `impersonateUser()` - Impersonate another user
- `stopImpersonating()` - End impersonation

> [!IMPORTANT]
> All admin functions require the user to have `role: 'admin'` in the database. The default role is set to "admin" in the Better Auth configuration, but this only applies to the first user or when explicitly set.

---

## Session Management

### Session Configuration
- **Expires in**: 7 days (604,800 seconds)
- **Update age**: 24 hours (86,400 seconds)
- **Maximum sessions**: 3 per user (multiSession plugin)
- **Storage**: Database via Prisma adapter

### Session Retrieval
```typescript
const session = await auth.api.getSession({
  headers: request.headers
});
// Returns: { user, session } or null
```

---

## API Routes

### Authentication API
- **Pattern**: `/api/auth/*`
- **Handler**: Better Auth handler (direct passthrough)
- **Middleware**: **Skipped** - no session/org context
- **Examples**:
  - `/api/auth/sign-in`
  - `/api/auth/sign-up`
  - `/api/auth/sign-out`
  - `/api/auth/session`

### Protected API
- **Pattern**: `/api/protected`
- **Auth check**: `ctx.session` must exist
- **Response**: 401 if unauthorized

### Custom API
- **Pattern**: `/user/toggle-role`
- **Method**: POST
- **Function**: Toggle user role (direct DB update)
- **Auth**: Relies on session context

---

## Key Files Reference

| File | Purpose |
|------|---------|
| [worker.tsx](file:///home/eivind/emelleby/kns-new/src/worker.tsx) | Main app definition, route configuration, middleware setup |
| [auth.ts](file:///home/eivind/emelleby/kns-new/src/lib/auth.ts) | Server-side Better Auth configuration |
| [auth-client.ts](file:///home/eivind/emelleby/kns-new/src/lib/auth-client.ts) | Client-side auth instance |
| [middlewareFunctions.ts](file:///home/eivind/emelleby/kns-new/src/lib/middlewareFunctions.ts) | Session & organization context setup |
| [admin/functions.ts](file:///home/eivind/emelleby/kns-new/src/app/pages/admin/functions.ts) | Admin plugin wrapper functions |
| [user/routes.ts](file:///home/eivind/emelleby/kns-new/src/app/pages/user/routes.ts) | User-facing auth routes (login, signup, logout) |

---

## Security Considerations

> [!WARNING]
> **Email Verification Disabled**: The system currently has `requireEmailVerification: false`. Consider enabling this for production.

> [!CAUTION]
> **Direct DB Updates**: The `/user/toggle-role` route directly updates the database without using Better Auth's admin plugin. This bypasses Better Auth's validation and should be reviewed.

> [!TIP]
> **Trusted Origins**: The system is configured with multiple trusted origins including localhost and wildcards. Review these for production deployment.

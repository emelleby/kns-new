import { route } from "rwsdk/router";
// import  { Login } from "./Login2";
import { sessions } from "@/session/store";
import LoginPage from "./Login";
// import Signup from "./Signup";

import BetterAuthSignup from "./BetterAuthSignup";

// route("/login", [Login]),
//  this was a problem with bundling
//  when we have single item in array => drop the brackets 
export const userRoutes = [
  route("/login", LoginPage),
  route("/logout", async function ({ request }) {
    const headers = new Headers();
    await sessions.remove(request, headers);
    headers.set("Location", "/");

    return new Response(null, {
      status: 302,
      headers,
    });
  }),
  route("/signup", BetterAuthSignup),
  route("/toggle-role", async ({ request }) => {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    try {
      const { userId, role } = await request.json() as { userId: string; role: string };

      // Import db dynamically to avoid circular deps if any, or just use standard import if available
      const { db } = await import("@/db");

      await db.user.update({
        where: { id: userId },
        data: { role },
      });

      return new Response(JSON.stringify({ success: true }), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      console.error("Failed to toggle role:", error);
      return new Response(JSON.stringify({ error: "Failed to toggle role" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),
];

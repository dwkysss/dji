import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Nama-nama cookie Supabase yang perlu dibersihkan saat session rusak
const SUPABASE_COOKIE_PREFIXES = ["sb-", "supabase-auth-token"];

function isSupabaseCookie(name: string): boolean {
  return SUPABASE_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Jangan jalankan logika auth pada halaman publik
  const isPublicPath =
    pathname === "/login" ||
    pathname === "/change-password" ||
    pathname === "/download" ||
    pathname.startsWith("/download") ||
    pathname.startsWith("/downloads") ||
    pathname.startsWith("/track") ||
    pathname.endsWith(".apk") ||
    pathname.includes("/print") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/~offline");

  // ─────────────────────────────────────────────────────────────────────────
  // FIX MASALAH 1: Deteksi penumpukan cookie yang bisa menyebabkan HTTP 431.
  //
  // Nginx memiliki batas default 32KB (4 buffer × 8KB) untuk seluruh request
  // header. Cookie Supabase (sb-*) bisa menumpuk hingga melebihi batas ini
  // terutama di tablet yang tidak pernah dibersihkan, menyebabkan Nginx
  // menolak request dan Chrome menampilkan "This page couldn't load".
  //
  // Solusi: Periksa ukuran header Cookie di sisi Next.js SEBELUM Nginx
  // berkesempatan menolak. Jika sudah > 20KB, paksa bersihkan cookie Supabase
  // dan arahkan ulang ke /login untuk sesi baru yang bersih.
  // ─────────────────────────────────────────────────────────────────────────
  // Batas aman 6KB (di bawah batas buffer header default Nginx 8KB / 4x8KB)
  // agar Next.js selalu sempat membersihkan cookie sebelum Nginx menolak dengan 400/431.
  const COOKIE_SIZE_LIMIT_BYTES = 6 * 1024; // 6KB
  const rawCookieHeader = request.headers.get("cookie") || "";
  const cookieSizeBytes = new TextEncoder().encode(rawCookieHeader).length;

  if (cookieSizeBytes > COOKIE_SIZE_LIMIT_BYTES) {
    const isHttps = request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
    if (!isPublicPath) {
      // Cookie sudah terlalu besar — bersihkan semua sb-* dan redirect ke login
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = "/login";
      loginUrl.searchParams.set("session_expired", "1");
      loginUrl.searchParams.set("reason", "cookie_overflow");

      const overflowResponse = NextResponse.redirect(loginUrl);

      // Hapus semua cookie Supabase yang menumpuk agar browser mendapat sesi bersih
      request.cookies.getAll().forEach(({ name }) => {
        if (isSupabaseCookie(name)) {
          overflowResponse.cookies.set(name, "", {
            maxAge: 0,
            path: "/",
            sameSite: "lax",
            secure: isHttps,
          });
        }
      });

      return overflowResponse;
    } else {
      // Jika sudah di halaman publik (seperti /login), bersihkan cookie langsung di response tanpa redirect loop
      const cleanResponse = NextResponse.next();
      request.cookies.getAll().forEach(({ name }) => {
        if (isSupabaseCookie(name)) {
          cleanResponse.cookies.set(name, "", {
            maxAge: 0,
            path: "/",
            sameSite: "lax",
            secure: isHttps,
          });
        }
      });
      return cleanResponse;
    }
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  try {
    const { data: { user }, error } = await supabase.auth.getUser();

    // Hanya redirect paksa ke /login jika error autentikasi yang jelas (401 / 403 atau token JWT rusak/kadaluarsa).
    // Jangan hapus cookie jika error bersifat transient / network timeout agar user tidak mental logout.
    if (error && !isPublicPath) {
      const isAuthError =
        error.status === 401 ||
        error.status === 403 ||
        error.message?.toLowerCase().includes("jwt") ||
        error.message?.toLowerCase().includes("token") ||
        error.message?.toLowerCase().includes("unauthorized");

      if (isAuthError) {
        const loginUrl = request.nextUrl.clone();
        loginUrl.pathname = "/login";
        loginUrl.searchParams.set("session_expired", "1");
        if (pathname && pathname !== "/" && pathname !== "/login") {
          loginUrl.searchParams.set("returnUrl", pathname + request.nextUrl.search);
        }

        const redirectResponse = NextResponse.redirect(loginUrl);

        // Hapus SEMUA cookie Supabase yang ada agar tidak ada sisa token rusak
        request.cookies.getAll().forEach(({ name }) => {
          if (isSupabaseCookie(name)) {
            redirectResponse.cookies.set(name, "", {
              maxAge: 0,
              path: "/",
              sameSite: "lax",
              secure: true,
            });
          }
        });

        return redirectResponse;
      }
    }
  } catch (e) {
    // Abaikan error jaringan (tablet offline sementara) agar halaman tidak membeku
    // Jika tablet offline, biarkan tetap lanjut - jangan paksa logout
  }

  return response;
}

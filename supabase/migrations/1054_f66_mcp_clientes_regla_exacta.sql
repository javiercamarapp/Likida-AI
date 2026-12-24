-- ═══════════════════════════════════════════════════════════════════════════
-- 1054 — MCP: LOS CLIENTES APROBADOS POR LA REGLA VIEJA VUELVEN A REVISIÓN (escaneo de seguridad 24-dic-2026, F66).
--
-- La 0440 y el código hasta el 3-dic-2026 aprobaban solos a los clientes cuyo destino estaba en un HOST conocido. Desde entonces solo se
-- aprueba la dirección de retorno exacta (CALLBACKS_CONOCIDOS en lib/mcp/oauth.ts) o la propia máquina del usuario, pero las filas ya
-- aprobadas se quedaron como estaban. Aquí, las que nadie decidió a mano (`estado_por` nulo) y no cumplen la regla exacta vuelven a
-- 'pendiente' (aparecen en /admin/compliance, donde el superadmin las aprueba o rechaza) y sus tokens vivos se revocan.
--
-- Nota: `estado_por` también queda nulo si se borró la cuenta de quien aprobó; esa fila vuelve a revisión, que es el lado seguro.
-- No borra nada. Compatible con el código desplegado. Lo que esté aprobado a mano, el retorno oficial y el loopback no cambian.
-- REVERSA: aprobar de nuevo el cliente en /admin/compliance (los tokens revocados no se reviven: la persona vuelve a conectar).
-- APLICACION DOBLE: idempotente; la segunda vez no encuentra filas.
-- ═══════════════════════════════════════════════════════════════════════════

with devueltos as (
  update public.mcp_oauth_cliente c
     set estado = 'pendiente', estado_en = null
   where c.estado = 'aprobado'
     and c.estado_por is null
     and (
       jsonb_typeof(c.redirect_uris) is distinct from 'array'
       or c.redirect_uris = '[]'::jsonb
       or exists (
         select 1
           from jsonb_array_elements_text(case when jsonb_typeof(c.redirect_uris) = 'array' then c.redirect_uris else '[]'::jsonb end) u(uri)
          where not (
            u.uri in (
              'https://claude.ai/api/mcp/auth_callback',
              'https://claude.com/api/mcp/auth_callback',
              'https://chatgpt.com/connector_platform_oauth_redirect',
              'https://platform.openai.com/apps-manage/oauth'
            )
            or u.uri ~* '^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(/|\?|#|$)'
          )
       )
     )
  returning c.id
)
update public.mcp_oauth_token t
   set revocado_en = now()
  from devueltos d
 where t.cliente_id = d.id
   and t.revocado_en is null;

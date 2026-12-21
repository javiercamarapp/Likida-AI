'use client';

import { useState } from 'react';
import './casillas.css';

/**
 * El código de seis dígitos del prototipo (`.cod`): seis casillas a la vista y UN solo campo real encima. Así el pegado, el
 * retroceso, el autollenado del teléfono (`one-time-code`) y el lector de pantalla funcionan sin repartir el valor en seis campos, y
 * el formulario sigue enviando `codigo` completo. Las casillas son decorativas; el nombre accesible es el `<label>` de quien la usa.
 */
export function Casillas({ id, enfocar = false }: { id: string; enfocar?: boolean }) {
  const [valor, setValor] = useState('');
  const [activa, setActiva] = useState(false);
  const actual = Math.min(valor.length, 5);
  return (
    <div className="cod">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <span key={i} className="inp" aria-hidden="true" data-activa={activa && i === actual ? '' : undefined}>{valor[i] ?? ''}</span>
      ))}
      <input
        id={id} name="codigo" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required data-anillo="envolvente"
        autoFocus={enfocar} value={valor}
        onChange={(e) => setValor(e.target.value.replace(/\D/g, '').slice(0, 6))}
        onPaste={(e) => {
          // Un código pegado con espacios («123 456») no debe perder el último dígito por `maxLength`.
          const limpio = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
          if (!limpio) return;
          e.preventDefault();
          setValor(limpio);
        }}
        onFocus={() => setActiva(true)} onBlur={() => setActiva(false)}
      />
    </div>
  );
}

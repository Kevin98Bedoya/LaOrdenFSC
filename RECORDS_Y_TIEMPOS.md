# Récords de referencia y cálculo de los tiempos por rango

Documento de referencia del bot de rangos de La Orden FSC (Firestorm Citadel / King of Ashes).
Los tiempos del bot están en [utils.js](utils.js) (`RANGOS`, en segundos) y se usan desde [commands/tiempo.js](commands/tiempo.js).

Sirve para recalcular todos los tiempos cuando cambie algún récord mundial (WR). El procedimiento está en la sección 4.

> **Qué es dato y qué es verificación.** Los récords, los tiempos de Exsomnis y las reglas del procedimiento los aportó el equipo. Las comprobaciones (secciones 5 y 6) las calculé contra la tabla del bot y se señalan las diferencias. Los tiempos intermedios de Trío, Dúo y Solo (sección 4.5) son un ajuste empírico, porque su derivación exacta no está documentada.

## 1. Récords mundiales de referencia (histórico del Discord)

| Equipo | Récord | Segundos |
|---|---|---|
| Squad (4) | 8:07 | 487 |
| Trío (3) | 8:43 | 523 |
| Dúo (2) | 9:57 | 597 |
| Solo (1) | 14:57 | 897 |

Estos valores **no** están en el código. El bot solo guarda los tiempos finales por rango.

## 2. Tiempos de Exsomnis (Squad)

Son la escala original de la que se parte. El bot la adapta al rango de 10:00 a 17:00 (sección 4.3).

| Rango | Exsomnis | Segundos |
|---|---|---|
| C | 11:00 | 660 |
| C+ | 10:30 | 630 |
| B | 9:50 | 590 |
| B+ | 9:20 | 560 |
| A | 9:00 | 540 |
| A+ | 8:40 | 520 |
| S | 8:30 | 510 |
| S+ | 8:10 | 490 |

Nota: 11:00 en Exsomnis es el tiempo mínimo para ser admitido. En el bot, el rango S de Squad queda en 10:50 (cerca de ese 11:00).

## 3. Principios

- **Menos jugadores = más difícil.** Un equipo pequeño recibe más tiempo absoluto, pero la ventaja sobre su propio récord se reduce. Así el bot penaliza jugar con menos gente y anima a coordinarse en equipos de 4.
- **La ventaja** es la diferencia entre el tiempo del rango S+ y el WR de ese tamaño de equipo.
- **Squad es la referencia.** Squad usa el 100 % de la ventaja y su rango C es siempre **17:00** (1020 s).
- **Todos los tiempos se redondean a múltiplos de 5 s.**

## 4. Procedimiento de cálculo

### 4.1 Paso 1: el WR es el 80 % del tiempo de S+

```
base_S+ = WR / 0,8
ventaja = base_S+ − WR            (= 25 % del WR)
```

### 4.2 Paso 2: penalización según el tamaño del equipo

Se le quita una fracción a la ventaja. Cuanto menos jugadores, mayor es la fracción:

| Equipo | Penalización a la ventaja |
|---|---|
| Squad (4) | 0 (ventaja completa) |
| Trío (3) | −1/6 |
| Dúo (2) | −1/3 |
| Solo (1) | −1/2 |

```
S+_n = WR_n + ventaja_n × (1 − penalización_n)      → redondear a 5 s
```

**Ejemplo (Trío)**, WR = 8:43 = 523 s:
1. `base_S+ = 523 / 0,8 = 653,75 s` ≈ 10:55.
2. `ventaja = 130,75 s` ≈ 2:10 (la ventaja completa, como si fuera Squad).
3. Penalización −1/6: `130,75 × 5/6 ≈ 109 s` ≈ 1:48. Redondeado a 5 s da 1:50.
4. `S+ Trío = 8:43 + 1:50 ≈ 10:33`, es decir, 10:30–10:35 (el cálculo exacto da 631,96 s → 630 s).

### 4.3 Paso 3: los demás rangos de Squad salen de la escala de Exsomnis

La escala de Exsomnis (490–660 s) se estira linealmente al rango del bot (600–1020 s). S+ de Exsomnis pasa a 10:00 y C pasa a 17:00:

```
tiempo_squad(rango) = 600 + (exsomnis(rango) − 490) × 420 / 170        → redondear a 5 s
```

Es decir, el factor es 420/170 ≈ 2,4706.

### 4.4 Paso 4: S+ de Trío, Dúo y Solo

Aplicar 4.1 y 4.2 con el WR de cada equipo (ver sección 5 con los valores).

### 4.5 Rangos intermedios de Trío, Dúo y Solo (ajuste empírico)

Cada rango de estos equipos es una función lineal del tiempo de Squad del mismo rango. Equivale a interpolar entre el ancla S+ y el ancla C de cada equipo:

```
tiempo_n(t) = S+_n + (t − 600) × (C_n − S+_n) / (1020 − 600)        → redondear a 5 s
```

con `t` = tiempo de Squad del rango. Anclas vigentes:

| Equipo | Ancla S+ | Ancla C |
|---|---|---|
| Trío | 640 | 1040 |
| Dúo | 700 | 1105 |
| Solo | 1015 | 1545 |

Con esas anclas, la fórmula reproduce toda la tabla con un error de 3 s o menos. **Lo que no está documentado es cómo se obtuvo el ancla C de cada equipo** (17:20, 18:25 y 25:45). Falta anotar ese paso.

## 5. Verificación: S+ calculado con el procedimiento frente al bot

WR en segundos, `base = WR/0,8`, `ventaja = base − WR`.

| Equipo | WR | base | ventaja | Penaliz. | Ventaja final | S+ calculado | Redondeado | S+ del bot |
|---|---|---|---|---|---|---|---|---|
| Squad | 487 | 608,75 | 121,75 | 0 | 121,75 | 608,75 | 610 (10:10) | **600 (10:00)** |
| Trío | 523 | 653,75 | 130,75 | 1/6 | 108,96 | 631,96 | 630 (10:30) | **640 (10:40)** |
| Dúo | 597 | 746,25 | 149,25 | 1/3 | 99,50 | 696,50 | 695 (11:35) | **700 (11:40)** |
| Solo | 897 | 1121,25 | 224,25 | 1/2 | 112,12 | 1009,12 | 1010 (16:50) | **1015 (16:55)** |

Diferencias entre el procedimiento y lo que hay en el bot:
- **Squad:** el procedimiento da 10:10, pero el bot usa 10:00. Se fijó 10:00 como límite inferior del rango 10:00–17:00 (la ventaja queda en 2:00 y no en 2:02).
- **Trío:** el procedimiento da 10:30 y el bot tiene 10:40. La primera versión del bot (21-07-2026) tenía exactamente 630. El 28-07-2026 se subió a 640 con el commit "Nerf a la penalización logística de Dúos y Tríos".
- **Dúo y Solo:** el bot está 5 s por encima del cálculo, dentro del margen de redondeo.

Con el procedimiento aplicado literalmente, Trío daría 10:30. El 10:40 actual se explica en la sección 5.1.

### 5.1 Por qué hay pequeños ajustes manuales sobre el cálculo

Las diferencias de la sección 5 (y las de 5 s de la sección 6) son **ajustes deliberados** sobre el resultado del procedimiento, no errores.

- **Exsomnis** exige para subir de rango hacer 2 runs, o cumplir además récords en Trío y Dúo a medida que se sube.
- **Este bot no lo exige:** para subir basta con cumplir el tiempo de la tabla, en el tamaño de equipo en el que se juega.
- Como el bot no compensa con esas exigencias extra, se hicieron **pequeños ajustes (de unos 5 a 10 s) en los tiempos** para que la dificultad real quede equiparable a la de Exsomnis. Por eso el Trío pasó de 10:30 a 10:40 en el commit del 28-07-2026.

Al recalcular, el resultado del procedimiento es el punto de partida, y estos ajustes se aplican después. Conviene anotar aquí el valor calculado y el valor final de cada ajuste, para que se pueda ver la diferencia.

## 6. Verificación: escala de Exsomnis a escala del bot (Squad)

| Rango | Exsomnis | Fórmula 4.3 | Redondeado | Bot |
|---|---|---|---|---|
| C | 11:00 | 1020,0 | 1020 | 1020 (17:00) |
| C+ | 10:30 | 945,9 | 945 | 945 (15:45) |
| B | 9:50 | 847,1 | 845 | 850 (14:10) |
| B+ | 9:20 | 772,9 | 775 | 770 (12:50) |
| A | 9:00 | 723,5 | 725 | 720 (12:00) |
| A+ | 8:40 | 674,1 | 675 | 675 (11:15) |
| S | 8:30 | 649,4 | 650 | 650 (10:50) |
| S+ | 8:10 | 600,0 | 600 | 600 (10:00) |

La fórmula reproduce la tabla de Squad con diferencias de 5 s o menos (B, B+ y A quedaron ±5 s respecto al redondeo estricto).

## 7. Tabla vigente (la del anuncio y la de `utils.js`)

| Rango | Squad | Trío (−1/6) | Dúo (−1/3) | Solo (−1/2) |
|---|---|---|---|---|
| C | 17:00 (1020) | 17:20 (1040) | 18:25 (1105) | 25:45 (1545) |
| C+ | 15:45 (945) | 16:10 (970) | 17:10 (1030) | 24:10 (1450) |
| B | 14:10 (850) | 14:40 (880) | 15:40 (940) | 22:10 (1330) |
| B+ | 12:50 (770) | 13:20 (800) | 14:25 (865) | 20:30 (1230) |
| A | 12:00 (720) | 12:35 (755) | 13:35 (815) | 19:25 (1165) |
| A+ | 11:15 (675) | 11:50 (710) | 12:50 (770) | 18:25 (1105) |
| S | 10:50 (650) | 11:30 (690) | 12:30 (750) | 17:55 (1075) |
| S+ | 10:00 (600) | 10:40 (640) | 11:40 (700) | 16:55 (1015) |

Nota: `utils.js` solo tiene `time` (Squad), `time3p` (Trío) y `time2p` (Dúo). **Solo no está implementado en el bot**; esa columna solo existe en el anuncio.

## 8. Historial de ajustes en el repositorio

- **2026-07-03**: primera versión, solo Squad (S+ 600, S 650, Sin-Rango 1020).
- **2026-07-21**: se añaden `time3p` y `time2p`. Trío S+ = 630 (coincide con el procedimiento), Dúo S+ = 645.
- **2026-07-28**: commit "Nerf a la penalización logística de Dúos y Tríos". S+ pasa a Trío 640 y Dúo 700, y el resto de rangos sube de forma parecida. Esa es la tabla actual.
- Los tiempos de Squad no han cambiado desde el primer commit.

## 9. Checklist cuando cambie un WR

1. Anotar el WR nuevo del equipo en la sección 1 (en segundos).
2. Calcular `base = WR / 0,8` y `ventaja = base − WR`.
3. Aplicar la penalización: Squad 0, Trío 1/6, Dúo 1/3, Solo 1/2. `S+ = WR + ventaja × (1 − penalización)`, redondeado a 5 s.
4. Si cambia el WR de Squad, decidir si 10:00 sigue siendo el S+ de Squad. Las anclas de Squad (10:00 y 17:00) fijan toda la escala de Exsomnis de las secciones 4.3 y 6.
5. Recalcular los rangos intermedios con 4.3 (Squad) y 4.5 (Trío, Dúo, Solo), usando el ancla S+ nueva y el ancla C vigente.
6. Redondear todo a múltiplos de 5 s.
7. Aplicar los pequeños ajustes manuales de la sección 5.1 (compensan que el bot no exige 2 runs ni récords en Trío/Dúo como Exsomnis) y anotar la diferencia con el valor calculado.
8. Actualizar `RANGOS` en [utils.js](utils.js) y publicar la tabla nueva en el Discord.

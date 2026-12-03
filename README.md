# Edytor SPO

Edytor SPO to lokalna aplikacja webowa do wizualnego definiowania grafu `G`, reguły
z `L` do `R`, wybierania dopasowania oraz wykonywania transformacji Single Pushout.

## Uruchomienie

Projekt nie wymaga instalowania bibliotek zewnętrznych. W katalogu projektu uruchom:

```bash
python3 -m app.server
```

Następnie otwórz [http://127.0.0.1:8000](http://127.0.0.1:8000).

Testy jednostkowe:

```bash
python3 -m unittest discover -v
```

## Obsługa

Ekran ma trzy kolumny:

- **po lewej** lista produkcji (dodawanie, duplikowanie, usuwanie), scenariusz wczytanego
  przykładu i **historia** zastosowanych produkcji `G₀ → G₁ → …`;
- **w środku** na jednej stronie: produkcja **L → R** (dwa płótna obok siebie) oraz graf **G**;
  przełącznik „Produkcja + G / Produkcja / Graf G” pozwala powiększyć jedną część;
- **po prawej** właściwości zaznaczonego elementu i mapowanie **„Co zachować”** (L → R).

Opcja **„zmiana etykiet zachowanych elementów”** (pole `relabel` produkcji) pozwala zachowanemu
elementowi dostać w R inną etykietę niż w L. Wtedy nie jest usuwany: zachowuje identyfikator i krawędzie.
Bez niej (czyste SPO) zmiana etykiety oznacza usunięcie i dodanie węzła.

Kolory w produkcji: niebieski = zachowany (numer łączy parę L↔R), czerwony = usuwany,
zielony = dodawany.

1. Zbuduj graf G oraz L i R produkcji (narzędzia: Zaznacz, Węzeł, Krawędź, Usuń;
   skróty V, N, E, D). Krawędź: kliknij węzeł początkowy, potem końcowy.
2. W panelu **Co zachować** wskaż obrazy elementów L w R.
3. **Znajdź dopasowania** i wybierz jedno (odznaki w G pokazują węzeł L).
4. **Zastosuj produkcję** albo **Krok po kroku**, żeby zobaczyć 5 etapów SPO:
   dopasowanie, usunięcie L∖R, wiszące krawędzie, graf pośredni, dodanie R∖L.
5. **Zastosuj do skutku** stosuje produkcje według kolejności na liście (wyżej = ważniejsza),
   aż żadna nie ma dopasowania; każdy krok trafia do historii.
6. **Animuj wyszukiwanie** odtwarza backtracking algorytmu dopasowania
   (kandydaci, próby, odrzucenia, powroty, znalezione dopasowania).
7. **Cofnij / Ponów** (Ctrl+Z / Ctrl+Shift+Z) lub kliknięcie wpisu historii przywraca
   dowolny wcześniejszy stan G. Ręczna edycja G po cofnięciu usuwa „przyszłe” kroki.

Projekt zapisuje się automatycznie w przeglądarce i można go pobrać/wczytać jako JSON.

## Przykłady i testy

Przycisk **Przykłady i testy** wczytuje gotowe scenariusze z katalogu `examples/`:

| Przykład | Co pokazuje |
|---|---|
| 1. Podstawowa zamiana węzła | dwa dopasowania, usunięcie + dodanie, wisząca krawędź |
| 2. Wiszące krawędzie (SPO vs DPO) | usunięcie węzła z 5 krawędziami; pusta lewa strona |
| 3. Sygnalizacja świetlna | atrybuty, trzy produkcje stosowane po kolei |
| 4. Budowa listy | pusta L, wielokrotne stosowanie, nowe identyfikatory `nowy_2`… |
| 5. Usuwanie samej krawędzi | zachowane węzły, krawędź równoległa o innej etykiecie zostaje |
| 6. Pętle i krawędzie równoległe | dopasowanie pętli, multikrawędzie, eksport CSV |
| 7. Brak dopasowania | produkcja bez dopasowania, potem z dopasowaniem |
| 8. Naprzemienny łańcuch | S→a→a→…→a ⇒ S→a→b→a→…, ta sama długość, łańcuch parzysty i nieparzysty; zmiana etykiet a → b bez usuwania węzłów, „Zastosuj do skutku” |

Każdy przykład ma scenariusz (kroki: produkcja, numer dopasowania, oczekiwany wynik).
W panelu scenariusza **Przygotuj krok** wybiera produkcję i dopasowanie, a potem wystarczy
„Krok po kroku” lub „Zastosuj produkcję”. Oczekiwane wyniki sprawdzają:

- przycisk **Uruchom testy wszystkich przykładów** w aplikacji (`GET /api/examples/check`),
- testy jednostkowe `tests/test_examples.py`.

## Format projektu JSON

```json
{
  "title": "", "description": "",
  "graph": { "nodes": [ { "id": "n1", "label": "A", "attributes": {}, "position": { "x": 200, "y": 180 } } ], "edges": [] },
  "productions": [
    {
      "id": "P1", "name": "Zamień B na D", "description": "",
      "left":  { "nodes": [], "edges": [] },
      "right": { "nodes": [], "edges": [] },
      "mapping": { "nodes": { "lA": "rA" }, "edges": {} }
    }
  ],
  "activeProduction": "P1",
  "history": [ { "productionId": "P1", "match": {}, "before": {}, "after": {}, "changes": {} } ],
  "historyIndex": 1,
  "scenario": { "steps": [ { "production": "P1", "match": 0, "expect": { "matches": 2 } } ] }
}
```

Stary format z jednym polem `"rule"` jest nadal akceptowany (staje się produkcją `P1`).
Mapowania mają postać `"id elementu L": "id elementu R"`. Są częściowe i
iniektywne. Mapowana krawędź musi zachowywać kierunek, końce oraz etykietę.

## Semantyka SPO

- dopasowanie jest iniektywnym, skierowanym i zachowującym etykiety osadzeniem `L` w `G`;
- atrybuty wzorca `L` muszą występować w dopasowanym elemencie `G` (graf `G` może mieć dodatkowe atrybuty);
- elementy `L` bez obrazu w `R` są usuwane;
- przy usunięciu węzła usuwane są wszystkie jego krawędzie incydentne (wiszące krawędzie);
- elementy `R` bez przeciwobrazu w `L` są dodawane;
- w zachowanym elemencie atrybuty wymienione w `L` są zastępowane atrybutami z `R`,
  a pozostałe atrybuty z `G` zostają bez zmian;
- identyfikatory dodawanych elementów są automatycznie rozstrzygane w razie kolizji.

## API

| Metoda | Ścieżka | Opis |
|---|---|---|
| POST | `/api/matches` | dopasowania L w G (`trace: true` zwraca też ślad backtrackingu) |
| POST | `/api/apply` | zastosowanie produkcji dla wybranego dopasowania |
| POST | `/api/validate` | walidacja i normalizacja całego projektu |
| POST | `/api/export/adjacency` | macierz CSV grafu G |
| GET | `/api/examples`, `/api/examples/<id>` | lista i treść przykładów |
| GET | `/api/examples/check` | uruchomienie scenariuszy wszystkich przykładów |

## Eksport CSV

Eksport dotyczy grafu `G` i ma postać skierowanej macierzy powiązań. Pierwszy
wiersz oraz pierwsza kolumna zawierają identyfikatory węzłów. Komórka `(i, j)`
zawiera liczbę krawędzi z `i` do `j`, więc eksport zachowuje pętle i multikrawędzie.
Plik jest kodowany jako UTF-8 z BOM, aby poprawnie otwierał się w arkuszach
kalkulacyjnych.

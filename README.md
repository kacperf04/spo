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

1. Zdefiniuj graf wejściowy na zakładce **Graf G**.
2. Zbuduj lewą i prawą stronę reguły na zakładkach **Reguła L** i **Reguła R**.
3. W panelu **Co zachować** określ mapowanie elementów z `L` do `R`.
4. Wybierz **Znajdź dopasowania**. Gdy istnieje ich kilka, kliknij właściwe.
5. Wybierz **Zastosuj wybrane SPO**.

Narzędzia pozwalają dodawać, przesuwać i usuwać węzły oraz krawędzie. W trybie
tworzenia krawędzi należy kolejno kliknąć jej węzeł początkowy i końcowy. Obsługiwane
są pętle, krawędzie równoległe, etykiety i dowolne atrybuty JSON.

## Format projektu JSON

```json
{
  "graph": {
    "nodes": [
      {
        "id": "n1",
        "label": "A",
        "attributes": { "color": "red" },
        "position": { "x": 200, "y": 180 }
      }
    ],
    "edges": []
  },
  "rule": {
    "left": { "nodes": [], "edges": [] },
    "right": { "nodes": [], "edges": [] },
    "mapping": { "nodes": {}, "edges": {} }
  }
}
```

Mapowania mają postać `"id elementu L": "id elementu R"`. Są częściowe i
iniektywne. Mapowana krawędź musi zachowywać kierunek, końce oraz etykietę.

## Semantyka SPO

- dopasowanie jest iniektywnym, skierowanym i zachowującym etykiety osadzeniem `L` w `G`;
- atrybuty wzorca `L` muszą występować w dopasowanym elemencie `G` (graf `G` może mieć dodatkowe atrybuty);
- elementy `L` bez obrazu w `R` są usuwane;
- przy usunięciu węzła usuwane są wszystkie jego krawędzie incydentne;
- elementy `R` bez przeciwobrazu w `L` są dodawane;
- identyfikatory dodawanych elementów są automatycznie rozstrzygane w razie kolizji.

## Eksport CSV

Eksport dotyczy grafu `G` i ma postać skierowanej macierzy powiązań. Pierwszy
wiersz oraz pierwsza kolumna zawierają identyfikatory węzłów. Komórka `(i, j)`
zawiera liczbę krawędzi z `i` do `j`, więc eksport zachowuje pętle i multikrawędzie.
Plik jest kodowany jako UTF-8 z BOM, aby poprawnie otwierał się w arkuszach
kalkulacyjnych.

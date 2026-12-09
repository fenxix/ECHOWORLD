# Конвейер подготовки персонажа (echo_human → rigged GLB)

Исходный `echo_human.glb` был статичной сеткой (285k вершин, без скелета и анимаций). Эти скрипты — всё, что превратило её
в `public/models/echo_human.glb`. Нужны Python 3 (numpy, scipy, Pillow, opencv) и g++. В игру они не входят.

Порядок (из этой папки, исходный файл — `/mnt/user-data/uploads/echo_human.glb`, пути правятся в `glbio`/`export_glb`):

1. `python3 clean.py` — склейка вершин по позиции, удаление вырожденных/дублирующих граней, лечение неманифолдных рёбер.
2. `g++ -O2 -std=c++17 -o simplify simplify.cpp && ./simplify mesh_clean.bin simp_18k.bin 18000 20 0.002` — децимация до 18 000 треугольников
   с сохранением UV-швов и топологии.
3. `python3 mkweights.py 0.04` — веса скиннинга (voxel bone-heat + анатомические маски + диффузия). Скелет — `skeleton.py`.
4. `python3 export_glb.py echo_human_rigged.glb` — сборка GLB (клипы генерирует `anim.py`).
5. `python3 verify_glb.py echo_human_rigged.glb` — независимая проверка файла (замкнутость, веса, швы, позы по спецификации glTF).

Клипы: idle, walk, run (циклы), collect, interact, scan, lantern (одноразовые, только верх тела), study (цикл, верх тела).
Левая рука в исходной модели слита с поясом, поэтому она почти неподвижна; жесты делает правая.
